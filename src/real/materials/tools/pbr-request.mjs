// Dev serves /real/pbr/<tier>/... directly. Production includes the catalog digest.
export function pbrRequestTier(url) {
  return new URL(url).pathname.match(/\/real\/(?:[0-9a-f]{64}\/)?pbr\/([^/]+)\//)?.[1];
}
