import {
  pathsFromMachine,
} from '@rulereplay/xstate';
import {
  createMachine,
} from 'xstate';

const machine = createMachine({
  id: 'consumer-machine',
  initial: 'idle',
  states: {
    idle: {
      on: {
        START: 'complete',
      },
    },
    complete: {
      type: 'final',
    },
  },
});

const paths = pathsFromMachine(machine, {
  maxSteps: 2,
  maxPaths: 10,
  events: [{ type: 'START' }],
});

if (
  !paths.some(
    path =>
      path.events[0]?.type === 'START' &&
      path.final.status === 'done',
  )
) {
  throw new Error('XState tarball consumer found no terminal path.');
}
