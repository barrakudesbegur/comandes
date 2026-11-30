import * as admin from './admin.ts';
import * as me from './me.ts';

/** The platform's procedures beyond auth, events, the menu read and customers. */
export const PROCEDURES = { ...me.PROCEDURES, ...admin.PROCEDURES };
