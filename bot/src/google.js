// Google auth from the environment, first match wins (see README: Running)

// Drive: list the template folder and share set-up HUDs
export const SCOPES = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive'];

// Accepts real line breaks or \n escapes, as copied from the key file.
const pem = (key) => key.replace(/\\n/g, '\n').trim();

export function authOptions(env = process.env) {
  const email = env.GOOGLE_SA_EMAIL?.trim();
  const key = env.GOOGLE_SA_PRIVATE_KEY?.trim();
  if (email || key) {
    if (!email || !key) throw new Error('Set both GOOGLE_SA_EMAIL and GOOGLE_SA_PRIVATE_KEY.');
    if (!pem(key).includes('PRIVATE KEY-----')) throw new Error('GOOGLE_SA_PRIVATE_KEY is not a PEM private key.');
    return { scopes: SCOPES, credentials: { client_email: email, private_key: pem(key) } };
  }

  const json = env.GOOGLE_SA_KEY?.trim();
  if (!json) return { scopes: SCOPES };
  let credentials;
  try {
    credentials = JSON.parse(json);
  } catch {
    throw new Error('GOOGLE_SA_KEY is not valid JSON.');
  }
  if (!credentials.client_email || !credentials.private_key) {
    throw new Error('GOOGLE_SA_KEY is missing client_email or private_key.');
  }
  return { scopes: SCOPES, credentials };
}
