import {
  mySqlDatabaseUrlWithName,
  verifyMySqlMigrationState,
} from '@rulereplay/mysql';

const url = mySqlDatabaseUrlWithName(
  'mysql://tester:secret@localhost/mysql',
  'rulereplay_consumer',
);
const proof = verifyMySqlMigrationState({
  repository: ['001_initial'],
  database: ['001_initial'],
});

if (
  new URL(url).pathname !==
    '/rulereplay_consumer' ||
  !proof.current
) {
  throw new Error(
    'MySQL tarball consumer contract drifted.',
  );
}
