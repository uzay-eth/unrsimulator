// ECON's compile-time switch for code outside src/econ. Vite turns it into a literal and Rollup drops the
// importers' ECON branches, so an ECON-off build leaves those files' own text untouched. Under Node tests
// import.meta.env is undefined and the switch is off.
export const ECON_BUILD = typeof import.meta.env === 'object' && import.meta.env.VITE_ECON === '1';
