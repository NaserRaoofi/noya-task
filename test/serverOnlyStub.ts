// Test-only stand-in for the "server-only" package.
//
// "server-only" has no runtime behavior of its own — its real protection is
// enforced by Next.js's bundler refusing to include it in a client bundle.
// Outside that bundler (i.e. under Vitest/Node), importing it unconditionally
// throws, since it can't distinguish "server" from "client" on its own. This
// stub is aliased in vitest.config.ts purely so tests can import
// server-only modules; it does not change what Next.js itself enforces.
export {};
