'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { FileStore } = require('./fileStore');
const { Collection } = require('./collection');

const COLLECTION_DEFS = {
  users: { uniqueFields: ['username'], timestamps: true },
  profiles: { uniqueFields: ['userId'], timestamps: true },
  plans: { uniqueFields: [], timestamps: true },
  recipes: { uniqueFields: [], timestamps: true },
  mealLogs: { uniqueFields: [], timestamps: true },
  waterLogs: { uniqueFields: [], timestamps: true },
  weightLogs: { uniqueFields: [], timestamps: true },
  workouts: { uniqueFields: [], timestamps: true },
  posts: { uniqueFields: [], timestamps: true },
  comments: { uniqueFields: [], timestamps: true },
  reactions: { uniqueFields: [], timestamps: true },
  notifications: { uniqueFields: [], timestamps: true },
  follows: { uniqueFields: [], timestamps: true },
  challenges: { uniqueFields: [], timestamps: true },
  challengeMembers: { uniqueFields: [], timestamps: true },
  badges: { uniqueFields: [], timestamps: true },
  // 健康集市
  marketProducts: { uniqueFields: [], timestamps: true },
  marketCategories: { uniqueFields: ['slug'], timestamps: true },
  marketCarts: { uniqueFields: ['userId'], timestamps: true },
  marketOrders: { uniqueFields: [], timestamps: true },
  marketReviews: { uniqueFields: [], timestamps: true }
};

function createDatabase(dataDir, options) {
  const opts = options || {};
  const store = new FileStore(dataDir, opts);
  store.init();
  const collections = {};
  Object.keys(COLLECTION_DEFS).forEach(name => {
    collections[name] = new Collection(store, name, COLLECTION_DEFS[name]);
  });
  return {
    store,
    collections,
    close() { store.clearCache(); }
  };
}

module.exports = { createDatabase, COLLECTION_DEFS };
