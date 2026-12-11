const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { mapListing } = require('../src/services/marketplaceService');

const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');

function baseRow(overrides = {}) {
  return {
    id: 'l1',
    seller_id: 's1',
    category_id: 'c1',
    category_name: 'Camping equipment',
    title: 'Rooftop tent',
    description: 'Barely used',
    listing_type: 'product',
    price_cents: 150000,
    currency: 'AED',
    inventory: 1,
    images_json: ['a.jpg'],
    status: 'published',
    condition: 'used',
    location_text: 'Dubai',
    show_contact_phone: false,
    contact_phone: '+971500000000', // raw column must never be read by mapListing
    is_featured: false,
    published_at: '2026-01-01T00:00:00Z',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    seller_profile_id: 's1',
    seller_first_name: 'Sam',
    seller_last_name: 'Seller',
    seller_username: 'sam',
    seller_avatar_url: null,
    seller_membership_label: 'Junior 1',
    seller_member_since: '2025-01-01T00:00:00Z',
    seller_membership_number: 'K-0001',
    favorited_by_me: true,
    ...overrides,
  };
}

describe('marketplace mapListing', () => {
  it('keeps legacy fields and adds classifieds fields', () => {
    const m = mapListing(baseRow());
    assert.equal(m.id, 'l1');
    assert.equal(m.sellerId, 's1');
    assert.equal(m.priceCents, 150000);
    assert.equal(m.categoryName, 'Camping equipment');
    assert.equal(m.condition, 'used');
    assert.equal(m.locationText, 'Dubai');
    assert.equal(m.showContactPhone, false);
    assert.equal(m.contactAvailable, false);
    assert.equal(m.favoritedByMe, true);
    assert.equal(m.updatedAt, '2026-01-02T00:00:00Z');
    assert.equal(m.seller.displayName, 'Sam Seller');
    assert.equal(m.seller.membershipLabel, 'Junior 1');
    assert.equal(m.seller.membershipNumber, 'K-0001');
  });

  it('never exposes the raw contact phone', () => {
    const m = mapListing(baseRow({ show_contact_phone: true }), { includeContact: true });
    assert.equal('contactPhone' in m, false);
  });

  it('omits phone when not opted in even with includeContact', () => {
    const m = mapListing(
      baseRow({ show_contact_phone: false, resolved_contact_phone: '+971511111111' }),
      { includeContact: true },
    );
    assert.equal('contactPhone' in m, false);
    assert.equal(m.contactAvailable, false);
  });

  it('omits phone when opted in but includeContact is not set (list endpoints)', () => {
    const m = mapListing(
      baseRow({
        show_contact_phone: true,
        resolved_contact_phone: '+971511111111',
        contact_available: true,
      }),
    );
    assert.equal('contactPhone' in m, false);
    assert.equal(m.contactAvailable, true);
  });

  it('includes phone only when opted in AND includeContact === true', () => {
    const m = mapListing(
      baseRow({ show_contact_phone: true, resolved_contact_phone: '+971511111111' }),
      { includeContact: true },
    );
    assert.equal(m.contactPhone, '+971511111111');
    assert.equal(m.contactAvailable, true);
  });

  it('omits favoritedByMe / seller when not joined', () => {
    const m = mapListing({
      id: 'x',
      seller_id: 's',
      title: 't',
      price_cents: 1,
      currency: 'AED',
      status: 'published',
    });
    assert.equal('favoritedByMe' in m, false);
    assert.equal('seller' in m, false);
  });
});

describe('marketplace classifieds contracts', () => {
  it('migration is additive and covers listings, favourites and conversations', () => {
    const sql = read('../migrations/033_marketplace_classifieds.sql');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS condition/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS show_contact_phone BOOLEAN NOT NULL DEFAULT FALSE/);
    assert.match(sql, /'sold'/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.marketplace_favourites/);
    assert.match(sql, /PRIMARY KEY \(user_id, listing_id\)/);
    assert.match(sql, /ALTER COLUMN trip_id DROP NOT NULL/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS listing_id UUID/);
    assert.match(sql, /type IN \('group', 'private', 'listing'\)/);
    assert.match(sql, /conversations_private_member_ck/);
    assert.match(sql, /idx_conversations_one_listing_per_buyer/);
    assert.doesNotMatch(sql, /^\s*DROP TABLE/im);
  });

  it('registers static favourite routes before /listings/:id', () => {
    const src = read('../src/routes/marketplaceRoutes.js');
    const byId = src.indexOf("'/listings/:id',");
    assert.ok(byId > -1);
    assert.ok(src.indexOf("'/favorites'") > -1 && src.indexOf("'/favorites'") < byId);
    assert.ok(
      src.indexOf("'/listings/favorites'") > -1 && src.indexOf("'/listings/favorites'") < byId,
    );
    assert.match(src, /'\/listings\/:id\/favorite'/);
    assert.match(src, /'\/listings\/:id\/similar'/);
    assert.match(src, /'\/listings\/:id\/contact'/);
  });

  it('list queries never select the resolved phone', () => {
    const src = read('../src/services/marketplaceService.js');
    const listFn = src.slice(
      src.indexOf('async function listListings'),
      src.indexOf('function assertCanSeeListing'),
    );
    assert.match(listFn, /withContact: false/);
    assert.doesNotMatch(listFn, /resolved_contact_phone/);
  });

  it('chat exposes listing conversation endpoint and service', () => {
    const routes = read('../src/routes/chatRoutes.js');
    const svc = read('../src/services/chatService.js');
    assert.match(routes, /'\/listings\/:listingId\/conversation'/);
    assert.match(svc, /async function openListingConversation/);
    assert.match(svc, /CANNOT_CHAT_WITH_SELF/);
    assert.match(svc, /LEFT JOIN trips t/);
    assert.match(svc, /module\.exports = \{[\s\S]*openListingConversation/);
  });
});
