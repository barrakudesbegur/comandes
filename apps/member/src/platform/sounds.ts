import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';

import newTicketSound from '../../assets/sounds/new-ticket.wav';
import readySound from '../../assets/sounds/ready.wav';

/**
 * The two sounds of the app (screens.md › Throughout: sounds for arrivals):
 * - `newTicket`: a ticket arrived at the bar view;
 * - `ready`: an order is ready (for the member who'll take it).
 *
 * Players are created on first use and reused. On iOS the sounds play in silent mode, mixed with other audio, so the
 * bar tablet is heard even when its switch is off. Browsers only allow sound after a tap on the page, so the web build
 * calls `sounds.unlock()` from the first tap (the bar view's acting member pick does it).
 */
export type SoundName = 'newTicket' | 'ready';

const sources: Readonly<Record<SoundName, number>> = { newTicket: newTicketSound, ready: readySound };
const players = new Map<SoundName, AudioPlayer>();
let configured: Promise<void> | undefined;

function configure(): Promise<void> {
  configured ??= setAudioModeAsync({
    playsInSilentMode: true,
    interruptionMode: 'mixWithOthers',
    shouldPlayInBackground: false,
  }).catch(() => {
    // Audio mode is a nicety: the sound still plays with the default mode.
  });
  return configured;
}

function player(name: SoundName): AudioPlayer {
  const existing = players.get(name);
  if (existing !== undefined) return existing;
  const created = createAudioPlayer(sources[name]);
  players.set(name, created);
  return created;
}

async function play(name: SoundName): Promise<void> {
  await configure();
  try {
    const sound = player(name);
    await sound.seekTo(0);
    sound.play();
  } catch {
    // A missing audio device or a browser that hasn't been unlocked yet: stay silent rather than fail the action.
  }
}

export const sounds = {
  newTicket: (): void => {
    void play('newTicket');
  },
  ready: (): void => {
    void play('ready');
  },
  /** Creates the players inside a user gesture, so the web lets them play later. */
  unlock: (): void => {
    void configure();
    player('newTicket');
    player('ready');
  },
};
