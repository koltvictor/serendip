/** "milo@milomiloscia.com" -> "Milo". The three of us sign in with our own addresses. */
export function firstName(email: string | null | undefined): string {
  if (!email) return "Someone";
  const local = email.split("@")[0].split(/[._+-]/)[0];
  return local ? local[0].toUpperCase() + local.slice(1) : email;
}
