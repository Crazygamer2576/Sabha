// The shared four-original browser fixture has an additional sign-out/restore
// path. It uses the same harmless entries created through all four real UIs.
process.env.SABHA_TEST_SIGNOUT='1';
await import('./integration-four-originals.mjs');
