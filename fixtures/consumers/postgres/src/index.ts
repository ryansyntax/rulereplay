import {
  databaseUrlWithName,
  verifyMigrationState,
} from '@rulereplay/postgres';

const url = databaseUrlWithName(
  'postgresql://tester:secret@localhost/postgres',
  'rulereplay_consumer',
);
const proof = verifyMigrationState({
  repository: ['001_initial'],
  database: ['001_initial'],
});

if (
  new URL(url).pathname !== '/rulereplay_consumer' ||
  !proof.current
) {
  throw new Error(
    'PostgreSQL tarball consumer contract drifted.',
  );
}
