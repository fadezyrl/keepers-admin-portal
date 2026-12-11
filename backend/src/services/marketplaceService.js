const { query, withTransaction } = require('../config/db');
const { AppError } = require('../utils/AppError');
const { assertPermission, hasPermission } = require('../middleware/auth');
const { writeAudit } = require('./auditService');
const paymentProvider = require('./paymentProvider');

const CONDITIONS = ['new', 'used'];
const SELLER_SETTABLE_STATUSES = ['draft', 'pending_review', 'archived', 'sold'];
const MANAGER_SETTABLE_STATUSES = [
  'draft',
  'pending_review',
  'published',
  'rejected',
  'archived',
  'sold',
];
const LOCATION_MAX = 200;
const PHONE_RE = /^\+?[0-9][0-9\s\-().]{5,29}$/;

/**
 * Shared SELECT + JOINs for listing reads.
 *  - $1 is always the actor id (for favouritedByMe).
 *  - The phone number itself is ONLY selected when `withContact` is true, and even then
 *    only resolves when the seller opted in (show_contact_phone). List queries never
 *    set `withContact`; they only get the boolean `contact_available`.
 */
function listingSelect({ withContact = false } = {}) {
  return `
    SELECT l.*,
           c.name AS category_name,
           c.slug AS category_slug,
           mp.id AS seller_profile_id,
           mp.first_name AS seller_first_name,
           mp.last_name AS seller_last_name,
           mp.username AS seller_username,
           mp.avatar_url AS seller_avatar_url,
           mp.membership_number AS seller_membership_number,
           mp.created_at AS seller_member_since,
           COALESCE(ml.display_name, ml.name) AS seller_membership_label,
           (f.user_id IS NOT NULL) AS favorited_by_me,
           (
             l.show_contact_phone
             AND COALESCE(NULLIF(btrim(l.contact_phone), ''), NULLIF(btrim(mp.phone), '')) IS NOT NULL
           ) AS contact_available
           ${
             withContact
               ? `, CASE WHEN l.show_contact_phone
                      THEN COALESCE(NULLIF(btrim(l.contact_phone), ''), NULLIF(btrim(mp.phone), ''))
                      ELSE NULL
                    END AS resolved_contact_phone`
               : ''
           }
    FROM marketplace_listings l
    LEFT JOIN marketplace_categories c ON c.id = l.category_id
    LEFT JOIN member_profiles mp ON mp.id = l.seller_id
    LEFT JOIN membership_levels ml ON ml.id = mp.membership_level_id
    LEFT JOIN marketplace_favourites f ON f.listing_id = l.id AND f.user_id = $1`;
}

function mapSeller(row) {
  if (!row.seller_profile_id) return undefined;
  const firstName = row.seller_first_name || '';
  const lastName = row.seller_last_name || '';
  const displayName = `${firstName} ${lastName}`.trim() || row.seller_username || null;
  return {
    id: row.seller_profile_id,
    firstName,
    lastName,
    displayName,
    username: row.seller_username || null,
    avatarUrl: row.seller_avatar_url || null,
    membershipLabel: row.seller_membership_label || null,
    memberSince: row.seller_member_since || null,
    membershipNumber: row.seller_membership_number || null,
  };
}

/**
 * Map a listing row to the API shape.
 * Contact phone is only exposed when ALL hold:
 *   - extras.includeContact === true
 *   - row.show_contact_phone is true
 *   - row.resolved_contact_phone was selected (never the raw contact_phone column)
 */
function mapListing(row, extras = {}) {
  const showContactPhone = Boolean(row.show_contact_phone);
  const resolvedPhone = row.resolved_contact_phone || null;
  const exposePhone = extras.includeContact === true && showContactPhone && Boolean(resolvedPhone);

  const mapped = {
    id: row.id,
    sellerId: row.seller_id,
    categoryId: row.category_id,
    categoryName: row.category_name || null,
    title: row.title,
    description: row.description,
    listingType: row.listing_type,
    priceCents: row.price_cents,
    currency: row.currency,
    inventory: row.inventory,
    images: row.images_json || [],
    status: row.status,
    condition: row.condition || null,
    locationText: row.location_text || null,
    showContactPhone,
    contactAvailable:
      row.contact_available !== undefined
        ? Boolean(row.contact_available)
        : Boolean(showContactPhone && resolvedPhone),
    isFeatured: row.is_featured,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
  };

  if (exposePhone) mapped.contactPhone = resolvedPhone;

  const seller = mapSeller(row);
  if (seller) mapped.seller = seller;

  if (row.favorited_by_me !== undefined) {
    mapped.favoritedByMe = Boolean(row.favorited_by_me);
  }
  return mapped;
}

function normalizeCondition(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const v = String(value).trim().toLowerCase();
  if (!CONDITIONS.includes(v)) {
    throw new AppError(400, 'VALIDATION_ERROR', "condition must be 'new' or 'used'");
  }
  return v;
}

function normalizeLocation(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const v = String(value).trim();
  if (!v) return null;
  if (v.length > LOCATION_MAX) {
    throw new AppError(400, 'VALIDATION_ERROR', `locationText max ${LOCATION_MAX} characters`);
  }
  return v;
}

function normalizeContactPhone(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const v = String(value).trim();
  if (!v) return null;
  if (!PHONE_RE.test(v)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'contactPhone is not a valid phone number');
  }
  return v;
}

function parseOptionalCents(value, name) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', `${name} must be a non-negative integer`);
  }
  return n;
}

function parseBool(value) {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  return false;
}

/** Fetch one listing (joined) by id; returns the raw row or null. */
async function loadListingRow(actorId, id, { withContact = false } = {}) {
  const res = await query(
    `${listingSelect({ withContact })}
     WHERE l.id = $2 AND l.deleted_at IS NULL`,
    [actorId, id],
  );
  return res.rows[0] || null;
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
  const params = [actor.id];
  const where = ['l.deleted_at IS NULL'];
  if (!canManage) {
    where.push(`l.status = 'published'`);
  } else if (filters.status) {
    params.push(filters.status);
    where.push(`l.status = $${params.length}`);
  }
  if (filters.categoryId) {
    params.push(filters.categoryId);
    where.push(`l.category_id = $${params.length}`);
  }
  if (filters.q) {
    params.push(`%${String(filters.q).trim()}%`);
    where.push(`(l.title ILIKE $${params.length} OR l.description ILIKE $${params.length})`);
  }
  const minPrice = parseOptionalCents(filters.minPriceCents, 'minPriceCents');
  if (minPrice != null) {
    params.push(minPrice);
    where.push(`l.price_cents >= $${params.length}`);
  }
  const maxPrice = parseOptionalCents(filters.maxPriceCents, 'maxPriceCents');
  if (maxPrice != null) {
    params.push(maxPrice);
    where.push(`l.price_cents <= $${params.length}`);
  }
  if (filters.condition !== undefined && filters.condition !== null && filters.condition !== '') {
    params.push(normalizeCondition(filters.condition));
    where.push(`l.condition = $${params.length}`);
  }
  let cursorClause = '';
  if (filters.cursor) {
    const [ts, id] = String(filters.cursor).split('|');
    params.push(ts, id);
    cursorClause = `AND (l.published_at, l.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
  }
  const lim = Math.min(Number(filters.limit) || 24, 50);
  params.push(lim);
  // withContact is intentionally false: list endpoints never carry phone numbers.
  const res = await query(
    `${listingSelect({ withContact: false })}
     WHERE ${where.join(' AND ')} ${cursorClause}
     ORDER BY l.published_at DESC NULLS LAST, l.id DESC
     LIMIT $${params.length}`,
    params,
  );
  const last = res.rows[res.rows.length - 1];
  return {
    items: res.rows.map((r) => mapListing(r)),
    nextCursor:
      last && last.published_at
        ? `${new Date(last.published_at).toISOString()}|${last.id}`
        : null,
  };
}

function assertCanSeeListing(actor, row) {
  const canSee =
    row.status === 'published' ||
    row.status === 'sold' ||
    row.seller_id === actor.id ||
    hasPermission(actor, 'marketplace.manage');
  if (!canSee) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
}

async function getListing(actor, id) {
  assertPermission(actor, 'marketplace.read');
  const row = await loadListingRow(actor.id, id, { withContact: true });
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  assertCanSeeListing(actor, row);
  const mapped = mapListing(row, { includeContact: true });
  // Sellers always get their configured contact_phone back for the edit form,
  // even when show_contact_phone is false (never exposed to other members).
  if (row.seller_id === actor.id) {
    mapped.contactPhone = row.contact_phone || mapped.contactPhone || null;
    mapped.showContactPhone = Boolean(row.show_contact_phone);
  }
  return mapped;
}

async function createListing(actor, body = {}, req) {
  assertPermission(actor, 'marketplace.sell');
  const title = String(body.title || '').trim();
  if (!title) throw new AppError(400, 'VALIDATION_ERROR', 'title required');
  const priceCents = Number(body.priceCents);
  if (!Number.isInteger(priceCents) || priceCents < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'priceCents must be a non-negative integer');
  }
  const condition = normalizeCondition(body.condition) ?? null;
  const locationText = normalizeLocation(body.locationText) ?? null;
  const contactPhone = normalizeContactPhone(body.contactPhone) ?? null;
  const showContactPhone = parseBool(body.showContactPhone);
  const status = body.status === 'pending_review' ? 'pending_review' : 'draft';
  const res = await query(
    `INSERT INTO marketplace_listings (
       seller_id, category_id, title, description, listing_type, price_cents, currency,
       inventory, images_json, status, condition, location_text, show_contact_phone, contact_phone
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14)
     RETURNING id`,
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
      condition,
      locationText,
      showContactPhone,
      contactPhone,
    ],
  );
  const newId = res.rows[0].id;
  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.listing.create',
    entityType: 'marketplace_listing',
    entityId: newId,
    req,
  });
  const row = await loadListingRow(actor.id, newId, { withContact: true });
  return mapListing(row, { includeContact: true });
}

const CONTENT_FIELDS = [
  'categoryId',
  'title',
  'description',
  'listingType',
  'priceCents',
  'currency',
  'inventory',
  'images',
  'condition',
  'locationText',
  'showContactPhone',
  'contactPhone',
];

async function updateMyListing(actor, id, body = {}, req) {
  assertPermission(actor, 'marketplace.sell');
  const existing = await query(
    `SELECT * FROM marketplace_listings WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  const isManager = hasPermission(actor, 'marketplace.manage');
  if (row.seller_id !== actor.id && !isManager) {
    throw new AppError(403, 'FORBIDDEN', 'Not your listing');
  }

  const allowedStatuses = isManager ? MANAGER_SETTABLE_STATUSES : SELLER_SETTABLE_STATUSES;
  let nextStatus = row.status;
  let explicitStatus = false;
  if (body.status !== undefined && body.status !== null && body.status !== '') {
    if (allowedStatuses.includes(body.status)) {
      nextStatus = body.status;
      explicitStatus = true;
    } else if (body.status !== row.status) {
      // e.g. a seller attempting to self-publish; never silently publish.
      if (body.status === 'published') {
        throw new AppError(403, 'FORBIDDEN', 'Only moderators can publish listings');
      }
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid status');
    }
  }
  if (!explicitStatus && body.submitForReview === true) {
    nextStatus = 'pending_review';
    explicitStatus = true;
  }

  // Sellers editing a published listing's content send it back to moderation
  // (unless they are explicitly deactivating it via archived/sold/draft).
  const contentEdited = CONTENT_FIELDS.some((k) => body[k] !== undefined);
  if (!isManager && row.status === 'published' && contentEdited && !explicitStatus) {
    nextStatus = 'pending_review';
  }
  // Non-managers can never end up on 'published' through this endpoint.
  if (!isManager && nextStatus === 'published' && row.status !== 'published') {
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

  const condition = normalizeCondition(body.condition);
  const locationText = normalizeLocation(body.locationText);
  const contactPhone = normalizeContactPhone(body.contactPhone);
  const showContactPhone =
    body.showContactPhone !== undefined ? parseBool(body.showContactPhone) : row.show_contact_phone;

  await query(
    `UPDATE marketplace_listings SET
       category_id = $2,
       title = $3,
       description = $4,
       listing_type = $5,
       price_cents = COALESCE($6, price_cents),
       currency = COALESCE($7, currency),
       inventory = COALESCE($8, inventory),
       images_json = $9::jsonb,
       status = $10,
       condition = $11,
       location_text = $12,
       show_contact_phone = $13,
       contact_phone = $14,
       published_at = CASE WHEN $10 = 'published' THEN COALESCE(published_at, NOW()) ELSE published_at END,
       updated_at = NOW()
     WHERE id = $1 AND deleted_at IS NULL`,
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
      nextStatus,
      condition !== undefined ? condition : row.condition,
      locationText !== undefined ? locationText : row.location_text,
      showContactPhone,
      contactPhone !== undefined ? contactPhone : row.contact_phone,
    ],
  );
  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.listing.update',
    entityType: 'marketplace_listing',
    entityId: id,
    metadata: { status: nextStatus },
    req,
  });
  const updated = await loadListingRow(actor.id, id, { withContact: true });
  return mapListing(updated, { includeContact: true });
}

/** Soft-delete (owner or manager). Listing disappears everywhere; chats/favourites cascade only on hard delete. */
async function softDeleteMyListing(actor, id, req) {
  assertPermission(actor, 'marketplace.sell');
  const existing = await query(
    `SELECT id, seller_id FROM marketplace_listings WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  if (row.seller_id !== actor.id && !hasPermission(actor, 'marketplace.manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Not your listing');
  }
  await query(
    `UPDATE marketplace_listings
     SET deleted_at = NOW(), status = 'archived', updated_at = NOW()
     WHERE id = $1`,
    [id],
  );
  await query(`DELETE FROM marketplace_cart_items WHERE listing_id = $1`, [id]);
  await writeAudit({
    actorId: actor.id,
    action: 'marketplace.listing.delete',
    entityType: 'marketplace_listing',
    entityId: id,
    req,
  });
  return { id, deleted: true };
}

async function listMyListings(actor, filters = {}) {
  assertPermission(actor, 'marketplace.sell');
  const res = await query(
    `${listingSelect({ withContact: false })}
     WHERE l.seller_id = $1 AND l.deleted_at IS NULL
     ORDER BY l.updated_at DESC
     LIMIT $2`,
    [actor.id, Math.min(Number(filters.limit) || 50, 100)],
  );
  return { items: res.rows.map((r) => mapListing(r)) };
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
     RETURNING id`,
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
  const row = await loadListingRow(actor.id, id, { withContact: false });
  return mapListing(row);
}

// ---------------------------------------------------------------------------
// Favourites
// ---------------------------------------------------------------------------

/**
 * Toggle (or explicitly set) a favourite.
 * @param {boolean} [desired] when provided, sets the state instead of toggling.
 */
async function toggleFavourite(actor, listingId, desired) {
  assertPermission(actor, 'marketplace.read');
  if (!listingId) throw new AppError(400, 'VALIDATION_ERROR', 'listingId required');
  const listing = await query(
    `SELECT id, seller_id, status FROM marketplace_listings
     WHERE id = $1 AND deleted_at IS NULL`,
    [listingId],
  );
  const row = listing.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');

  // Unfavouriting is always allowed once the row exists; favouriting needs visibility.
  const wantsFavourite = async () => {
    assertCanSeeListing(actor, row);
    await query(
      `INSERT INTO marketplace_favourites (user_id, listing_id)
       VALUES ($1, $2) ON CONFLICT (user_id, listing_id) DO NOTHING`,
      [actor.id, listingId],
    );
    return true;
  };
  const wantsRemove = async () => {
    await query(
      `DELETE FROM marketplace_favourites WHERE user_id = $1 AND listing_id = $2`,
      [actor.id, listingId],
    );
    return false;
  };

  let favorited;
  if (desired === true) {
    favorited = await wantsFavourite();
  } else if (desired === false) {
    favorited = await wantsRemove();
  } else {
    const del = await query(
      `DELETE FROM marketplace_favourites WHERE user_id = $1 AND listing_id = $2`,
      [actor.id, listingId],
    );
    favorited = del.rowCount > 0 ? false : await wantsFavourite();
  }
  return { listingId, favorited };
}

async function listFavourites(actor, filters = {}) {
  assertPermission(actor, 'marketplace.read');
  const lim = Math.min(Math.max(Number(filters.limit) || 50, 1), 100);
  const res = await query(
    `${listingSelect({ withContact: false })}
     JOIN marketplace_favourites fav ON fav.listing_id = l.id AND fav.user_id = $1
     WHERE l.deleted_at IS NULL
       AND l.status IN ('published', 'sold')
     ORDER BY fav.created_at DESC
     LIMIT $2`,
    [actor.id, lim],
  );
  return { items: res.rows.map((r) => mapListing(r)) };
}

async function listSimilarListings(actor, listingId, { limit } = {}) {
  assertPermission(actor, 'marketplace.read');
  const base = await query(
    `SELECT id, seller_id, status, category_id FROM marketplace_listings
     WHERE id = $1 AND deleted_at IS NULL`,
    [listingId],
  );
  const row = base.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  assertCanSeeListing(actor, row);
  if (!row.category_id) return { items: [] };

  const lim = Math.min(Math.max(Number(limit) || 6, 1), 12);
  const res = await query(
    `${listingSelect({ withContact: false })}
     WHERE l.deleted_at IS NULL
       AND l.status = 'published'
       AND l.category_id = $2
       AND l.id <> $3
     ORDER BY l.published_at DESC NULLS LAST, l.id DESC
     LIMIT $4`,
    [actor.id, row.category_id, listingId, lim],
  );
  return { items: res.rows.map((r) => mapListing(r)) };
}

/**
 * Contact details for a listing.
 *  - Buyers/others: only when the seller opted in (show_contact_phone) AND a phone exists.
 *  - The seller can always see their own configured contact.
 * Never leaks a phone when show_contact_phone is false (for non-owners).
 */
async function getListingContact(actor, listingId) {
  assertPermission(actor, 'marketplace.read');
  const res = await query(
    `SELECT l.id, l.seller_id, l.status, l.show_contact_phone,
            COALESCE(NULLIF(btrim(l.contact_phone), ''), NULLIF(btrim(mp.phone), '')) AS phone
     FROM marketplace_listings l
     LEFT JOIN member_profiles mp ON mp.id = l.seller_id
     WHERE l.id = $1 AND l.deleted_at IS NULL`,
    [listingId],
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Listing not found');

  if (row.seller_id === actor.id) {
    const available = Boolean(row.show_contact_phone && row.phone);
    return { phone: row.phone || null, available };
  }

  const canManage = hasPermission(actor, 'marketplace.manage');
  if (row.status !== 'published' && !canManage) {
    throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  }
  if (!row.show_contact_phone) {
    throw new AppError(403, 'CONTACT_NOT_SHARED', 'Seller has not shared a contact number');
  }
  if (!row.phone) {
    throw new AppError(404, 'NOT_FOUND', 'No contact number available');
  }
  return { phone: row.phone, available: true };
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
  softDeleteMyListing,
  listMyListings,
  moderateListing,
  toggleFavourite,
  listFavourites,
  listSimilarListings,
  getListingContact,
  getCart,
  upsertCartItem,
  removeCartItem,
  createOrder,
  listOrders,
  getOrder,
  mapListing,
};
