import { Store } from '../src/store.js';
import { Pointman } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = sim.DEMO_NOW;
/** Pointman with the demo's week, a pretend web, a stand-in writer and a recording sender. */
export async function demo({ setup = true, now = NOW } = {}) {
  const clock = { t: now };
  const sender = sim.fakeSender();
  const pm = await Pointman.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', demo: true, publicUrl: 'https://pm.example', fetch: sim.fakeFetch(), writer: sim.fakeWriter(), send: sender });
  if (setup) await sim.demoSetup(pm, clock);
  pm.demo = false;
  return { pm, clock, sender, sim };
}
export const byName = (pm, first) => pm.data.prospects.find((p) => p.first === first);
export const draftOf = (pm, first, state = 'draft') => pm.data.drafts.find((d) => d.prospectId === byName(pm, first).id && d.state === state);
