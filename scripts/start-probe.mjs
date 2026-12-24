// Starts the API on the trial database built by `npm run import:all` (npm run start:probe).
// .env is loaded first (node --env-file-if-exists), these values replace its database, port and address,
// so the normal API on :3000 keeps running. Without SMTP the login links are printed here, for every account.
process.env.DATABASE_URL = 'file:./data/probe.db';
process.env.PORT = process.env.PROBE_PORT ?? '3001';
process.env.APP_URL = `http://localhost:${process.env.PORT}`;
process.env.SMTP_HOST = '';
// Own picture folder (copied by import:all), so replacing or removing a picture here never touches the live files.
process.env.IMAGES_DIR = 'data/probe-images';
await import('../dist/main.js');
