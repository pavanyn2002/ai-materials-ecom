// Ids the chrome's server and client halves share (TF-UI-03), in a module with no client code: a
// value imported from a 'use client' module is a client reference on the server, not the value.

/** The id of the profile menu's sign-out item, an action rather than a page. */
export const SIGN_OUT = 'sign-out';
