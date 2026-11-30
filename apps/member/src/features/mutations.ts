/**
 * Every feature's mutation definitions, imported once at startup by the root layout. A mutation paused offline is
 * persisted and resumed after a restart only if its definition is registered before the cache is restored
 * (ADR 0007), so each feature lists its `mutations.ts` here.
 */
import './session/mutations.ts';
import './selling/mutations.ts';
import './orders/mutations.ts';
import './bar/mutations.ts';
import './manage/mutations.ts';
import './manage/stock/mutations.ts';
import './manage/collaborators/mutations.ts';
import './admin/mutations.ts';
