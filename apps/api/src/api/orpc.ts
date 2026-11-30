import { implement } from '@orpc/server';

import { type AuthKind, contract } from '@comandes/contract';

import type { Caller } from '../auth/caller.ts';
import { ApiProblem } from '../http/problem.ts';
import type { ApiContext } from './context.ts';

/**
 * The contract's implementer. Every procedure is `os.<group>.<name>.handler(...)`; the guard below enforces the
 * contract's `auth` meta (which credentials an operation accepts) before any handler runs, so a handler only checks
 * what's specific to it (roles, ownership, scopes).
 */

function accepts(kind: AuthKind, caller: Caller): boolean {
  const { credential, client } = caller;
  switch (kind) {
    case 'public':
      return true;
    case 'client':
      return (
        client !== undefined &&
        (credential.kind === 'none' || credential.kind === 'customer' || credential.kind === 'pay')
      );
    case 'customer':
      return credential.kind === 'customer';
    case 'pay':
      return credential.kind === 'pay';
    case 'member':
      return credential.kind === 'session';
    case 'secret':
      return credential.kind === 'secret';
    case 'ticket':
      // Tickets open streams only, which the Worker serves outside oRPC.
      return false;
  }
}

export const os = implement(contract)
  .$context<ApiContext>()
  .use(({ context, procedure, next }) => {
    const { auth } = procedure['~orpc'].meta;
    if (!auth.some((kind) => accepts(kind, context.caller))) {
      throw context.caller.credential.kind === 'none' && context.caller.client === undefined
        ? new ApiProblem('unauthorized', {}, 'Sign in, or send `Comandes-Client`.')
        : new ApiProblem('forbidden', {}, 'These credentials can’t do that.');
    }
    return next();
  });
