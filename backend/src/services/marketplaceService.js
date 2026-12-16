const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { writeAudit } = require('./auditService');
const paymentProvider = require('./paymentProvider');

function mapListing(row) {
  return {
    id: row.id,
    sellerId: row.seller_id,
    categoryId: row.category_id,
    title: row.title,
    description: row.description,
    listingType: row.listing_type,
    priceCents: row.price_cents,
    currency: row.currency,
    inventory: row.inventory,
    images: row.images_json || [],
    status: row.status,
    isFeatured: row.is_featured,
    publishedAt: row.published_at,
    createdAt: row.created_at,
  };
}

async function listCategories(actor) {
  assertPermission(actor, 'marketplace.read');
  const res = await query(
    `SELECT * FROM marketplace_categories WHERE is_active = TRUE ORDER BY display_order ASC`,
  );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
    })),
  };
}

async function listListings(actor, filters = {}) {
  assertPermission(actor, 'marketplace.read');
  const canManage = hasPermission(actor, 'marketplace.manage');
  const params = [];
  const where = ['deleted_at IS NULL'];
  if (!canManage) {
    where.push(`status = 'published'`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  if (filters.categoryId) {
    params.push(filters.categoryId);
    where.push(`category_id = $${params.length}`);
  }
  if (filters.q) {
    params.push(`%${String(filters.q).trim()}%`);
    where.push(`(title ILIKE $${params.length} OR description ILIKE $${params.length})`);
  }
  let cursorClause = '';
  if (filters.cursor) {
    const [ts, id] = String(filters.cursor).split('|');
    params.push(ts, id);
    cursorClause = `AND (published_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
  }
  const lim = Math.min(Number(filters.limit) || 24, 50);
  params.push(lim);
  const res = await query(
    `SELECT * FROM marketplace_listings
     WHERE ${where.join(' AND ')} ${cursorClause}
     ORDER BY published_at DESC NULLS LAST, id DESC
     LIMIT $${params.length}`,
    params,
  );
  const last = res.rows[res.rows.length - 1];
  return {
    items: res.rows.map(mapListing),
    nextCursor:
      last && last.published_at
        ? `${new Date(last.published_at).toISOString()}|${last.id}`
        : null,
  };
}

async function getListing(actor, id) {
  assertPermission(actor, 'marketplace.read');
  const res = await query(
    `SELECT * FROM marketplace_listings WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  const canSee =
    row.status === 'published' ||
    row.seller_id === actor.id ||
    hasPermission(actor, 'marketplace.manage');
  if (!canSee) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  return mapListing(row);
}

async function createListing(actor, body = {}, req) {
  assertPermission(actor, 'marketplace.sell');
  const title = String(body.title || '').trim();
  if (!title) throw new AppError(400, 'VALIDATION_ERROR', 'title required');
  const priceCents = Number(body.priceCents);
  if (!Number.isInteger(priceCents) || priceCents < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'priceCents must be a non-negative integer');
  }
  const status = body.status === 'pending_review' ? 'pending_review' : 'draft';
  const res = await query(
    `INSERT INTO marketplace_listings (
       seller_id, category_id, title, description, listing_type, price_cents, currency,
       inventory, images_json, status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
     RETURNING *`,
    [
      actor.id,
      body.categoryId || null,
      title,
      body.description || null,
      body.listingType === 'service' ? 'service' : 'product',
      priceCents,
      body.currency || 'AED',
      Math.max(0, Number(body.inventory) || 1),
      JSON.stringify(Array.isArray(body.images) ? body.images.slice(0, 12) : []),
      status,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.listing.create',
    entityType: 'marketplace_listing',
    entityId: res.rows[0].id,
    req,
  });
  return mapListing(res.rows[0]);
}

async function updateMyListing(actor, id, body = {}, req) {
  assertPermission(actor, 'marketplace.sell');
  const existing = await query(
    `SELECT * FROM marketplace_listings WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  if (row.seller_id !== actor.id && !hasPermission(actor, 'marketplace.manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Not your listing');
  }
  if (['published'].includes(row.status) && !hasPermission(actor, 'marketplace.manage')) {
    // Seller edits to published listings go back to review
  }

  let nextStatus = row.status;
  if (body.status === 'draft' || body.status === 'pending_review') {
    nextStatus = body.status;
  } else if (body.submitForReview === true) {
    nextStatus = 'pending_review';
  }

  if (body.priceCents != null) {
    const priceCents = Number(body.priceCents);
    if (!Number.isInteger(priceCents) || priceCents < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'priceCents must be a non-negative integer');
    }
  }

  const title = body.title != null ? String(body.title).trim() : row.title;
  if (!title) throw new AppError(400, 'VALIDATION_ERROR', 'title required');

  const images = Array.isArray(body.images)
    ? body.images.slice(0, 12)
    : row.images_json;

  const res = await query(
    `UPDATE marketplace_listings SET
       category_id = COALESCE($2, category_id),
       title = $3,
       description = COALESCE($4, description),
       listing_type = COALESCE($5, listing_type),
       price_cents = COALESCE($6, price_cents),
       currency = COALESCE($7, currency),
       inventory = COALESCE($8, inventory),
       images_json = $9::jsonb,
       status = $10,
       published_at = CASE WHEN $10 = 'published' THEN COALESCE(published_at, NOW()) ELSE published_at END,
       updated_at = NOW()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [
      id,
      body.categoryId !== undefined ? body.categoryId || null : row.category_id,
      title,
      body.description !== undefined ? body.description : row.description,
      body.listingType === 'service' || body.listingType === 'product'
        ? body.listingType
        : row.listing_type,
      body.priceCents != null ? Number(body.priceCents) : null,
      body.currency || null,
      body.inventory != null ? Math.max(0, Number(body.inventory)) : null,
      JSON.stringify(images || []),
      nextStatus === 'published' && !hasPermission(actor, 'marketplace.manage')
        ? 'pending_review'
        : nextStatus,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.listing.update',
    entityType: 'marketplace_listing',
    entityId: id,
    metadata: { status: res.rows[0].status },
    req,
  });
  return mapListing(res.rows[0]);
}

async function listMyListings(actor, filters = {}) {
  assertPermission(actor, 'marketplace.sell');
  const res = await query(
    `SELECT * FROM marketplace_listings
     WHERE seller_id = $1 AND deleted_at IS NULL
     ORDER BY updated_at DESC
     LIMIT $2`,
    [actor.id, Math.min(Number(filters.limit) || 50, 100)],
  );
  return { items: res.rows.map(mapListing) };
}

async function moderateListing(actor, id, body = {}, req) {
  assertPermission(actor, 'marketplace.manage');
  const status = body.status;
  if (!['published', 'rejected', 'archived', 'pending_review'].includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
  }
  const res = await query(
    `UPDATE marketplace_listings SET
       status = $2,
       is_featured = COALESCE($3, is_featured),
       published_at = CASE WHEN $2 = 'published' THEN COALESCE(published_at, NOW()) ELSE published_at END,
       updated_at = NOW()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, status, body.isFeatured],
  );
  if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.listing.moderate',
    entityType: 'marketplace_listing',
    entityId: id,
    metadata: { status },
    req,
  });
  return mapListing(res.rows[0]);
}

async function getCart(actor) {
  assertPermission(actor, 'marketplace.read');
  const res = await query(
    `SELECT c.*, l.title, l.price_cents, l.currency, l.inventory, l.status, l.images_json
     FROM marketplace_cart_items c
     JOIN marketplace_listings l ON l.id = c.listing_id
     WHERE c.user_id = $1 AND l.deleted_at IS NULL`,
    [actor.id],
  );
  const items = res.rows.map((r) => ({
    id: r.id,
    listingId: r.listing_id,
    title: r.title,
    quantity: r.quantity,
    unitPriceCents: r.price_cents,
    currency: r.currency,
    inventory: r.inventory,
    listingStatus: r.status,
    lineTotalCents: r.price_cents * r.quantity,
    images: r.images_json || [],
  }));
  const subtotal = items.reduce((s, i) => s + i.lineTotalCents, 0);
  return { items, subtotalCents: subtotal, currency: items[0]?.currency || 'AED' };
}

async function upsertCartItem(actor, body = {}) {
  assertPermission(actor, 'marketplace.read');
  const listingId = body.listingId;
  const quantity = Math.min(99, Math.max(1, Number(body.quantity) || 1));
  if (!listingId) throw new AppError(400, 'VALIDATION_ERROR', 'listingId required');
  const listing = await query(
    `SELECT * FROM marketplace_listings WHERE id = $1 AND deleted_at IS NULL AND status = 'published'`,
    [listingId],
  );
  if (!listing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Listing not available');
  if (listing.rows[0].inventory < quantity) {
    throw new AppError(400, 'INSUFFICIENT_INVENTORY', 'Not enough inventory');
  }
  await query(
    `INSERT INTO marketplace_cart_items (user_id, listing_id, quantity)
     VALUES ($1,$2,$3)
     ON CONFLICT (user_id, listing_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = NOW()`,
    [actor.id, listingId, quantity],
  );
  return getCart(actor);
}

async function removeCartItem(actor, listingId) {
  assertPermission(actor, 'marketplace.read');
  await query(
    `DELETE FROM marketplace_cart_items WHERE user_id = $1 AND listing_id = $2`,
    [actor.id, listingId],
  );
  return getCart(actor);
}

async function createOrder(actor, req) {
  assertPermission(actor, 'marketplace.read');
  const order = await withTransaction(async (client) => {
    const cart = await client.query(
      `SELECT c.*, l.title, l.price_cents, l.currency, l.inventory, l.status, l.seller_id
       FROM marketplace_cart_items c
       JOIN marketplace_listings l ON l.id = c.listing_id
       WHERE c.user_id = $1 AND l.deleted_at IS NULL
       FOR UPDATE OF c, l`,
      [actor.id],
    );
    if (!cart.rows.length) throw new AppError(400, 'EMPTY_CART', 'Cart is empty');

    let subtotal = 0;
    const lines = [];
    for (const row of cart.rows) {
      if (row.status !== 'published') {
        throw new AppError(409, 'LISTING_UNAVAILABLE', `Listing unavailable: ${row.title}`);
      }
      if (row.inventory < row.quantity) {
        throw new AppError(409, 'INSUFFICIENT_INVENTORY', `Insufficient inventory for ${row.title}`);
      }
      const lineTotal = row.price_cents * row.quantity;
      subtotal += lineTotal;
      lines.push({
        listingId: row.listing_id,
        title: row.title,
        unitPriceCents: row.price_cents,
        quantity: row.quantity,
        lineTotalCents: lineTotal,
      });
      await client.query(
        `UPDATE marketplace_listings SET inventory = inventory - $2, updated_at = NOW() WHERE id = $1`,
        [row.listing_id, row.quantity],
      );
    }

    const currency = cart.rows[0].currency || 'AED';
    const ord = await client.query(
      `INSERT INTO marketplace_orders (
         buyer_id, status, currency, subtotal_cents, total_cents, snapshot_json
       ) VALUES ($1,'pending_payment',$2,$3,$3,$4::jsonb)
       RETURNING *`,
      [actor.id, currency, subtotal, JSON.stringify({ lines })],
    );
    for (const line of lines) {
      await client.query(
        `INSERT INTO marketplace_order_items (
           order_id, listing_id, title_snapshot, unit_price_cents, quantity, line_total_cents
         ) VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          ord.rows[0].id,
          line.listingId,
          line.title,
          line.unitPriceCents,
          line.quantity,
          line.lineTotalCents,
        ],
      );
    }
    await client.query(`DELETE FROM marketplace_cart_items WHERE user_id = $1`, [actor.id]);

    const intentPayload = await paymentProvider.createPaymentIntent({
      orderId: ord.rows[0].id,
      amountCents: subtotal,
      currency,
    });
    await client.query(
      `INSERT INTO payment_intents (order_id, provider, provider_ref, status, amount_cents, currency, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [
        ord.rows[0].id,
        intentPayload.provider,
        intentPayload.providerRef,
        intentPayload.status,
        subtotal,
        currency,
        JSON.stringify({ message: intentPayload.message || null }),
      ],
    );
    return { order: ord.rows[0], payment: intentPayload };
  });

  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.order.create',
    entityType: 'marketplace_order',
    entityId: order.order.id,
    metadata: { totalCents: order.order.total_cents, paymentStatus: order.payment.status },
    req,
  });

  return {
    id: order.order.id,
    status: order.order.status,
    totalCents: order.order.total_cents,
    currency: order.order.currency,
    payment: order.payment,
  };
}

async function listOrders(actor) {
  assertPermission(actor, 'marketplace.read');
  const canManage = hasPermission(actor, 'marketplace.manage');
  const res = canManage
    ? await query(`SELECT * FROM marketplace_orders ORDER BY created_at DESC LIMIT 100`)
    : await query(
        `SELECT * FROM marketplace_orders WHERE buyer_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [actor.id],
      );
  return {
    items: res.rows.map((r) => ({
      id: r.id,
      buyerId: r.buyer_id,
      status: r.status,
      totalCents: r.total_cents,
      currency: r.currency,
      createdAt: r.created_at,
    })),
  };
}

async function getOrder(actor, id) {
  assertPermission(actor, 'marketplace.read');
  const res = await query(`SELECT * FROM marketplace_orders WHERE id = $1`, [id]);
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  if (row.buyer_id !== actor.id && !hasPermission(actor, 'marketplace.manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view this order');
  }
  const items = await query(
    `SELECT * FROM marketplace_order_items WHERE order_id = $1`,
    [id],
  );
  const payment = await query(
    `SELECT * FROM payment_intents WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [id],
  );
  return {
    id: row.id,
    status: row.status,
    totalCents: row.total_cents,
    subtotalCents: row.subtotal_cents,
    currency: row.currency,
    items: items.rows.map((i) => ({
      title: i.title_snapshot,
      unitPriceCents: i.unit_price_cents,
      quantity: i.quantity,
      lineTotalCents: i.line_total_cents,
    })),
    payment: payment.rows[0]
      ? {
          status: payment.rows[0].status,
          provider: payment.rows[0].provider,
          amountCents: payment.rows[0].amount_cents,
        }
      : null,
  };
}

module.exports = {
  listCategories,
  listListings,
  getListing,
  createListing,
  updateMyListing,
  listMyListings,
  moderateListing,
  getCart,
  upsertCartItem,
  removeCartItem,
  createOrder,
  listOrders,
  getOrder,
  mapListing,
};
