// Vite embeds the digest of the verified asset catalog in production builds.
// Dev servers and unbundled tools read the original public/real tree.
export const realAssetDirectory = typeof __REAL_ASSET_STAMP__ === 'undefined'
  ? 'real/'
  : `real/${__REAL_ASSET_STAMP__}/`;
