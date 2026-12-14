import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { AwsClient } from "aws4fetch";

/** Reads one object from the raw archive: R2 in production, a local folder in development. */
export async function getObject(key: string): Promise<Uint8Array> {
  if ((process.env.STORAGE_BACKEND ?? "local") === "r2") {
    const account = process.env.R2_ACCOUNT_ID;
    const accessKeyId = process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    const bucket = process.env.R2_BUCKET ?? "serendip-archive";
    if (!account || !accessKeyId || !secretAccessKey) throw new Error("R2 credentials are not set");
    const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
    const encoded = key.split("/").map(encodeURIComponent).join("/");
    const res = await client.fetch(`https://${account}.r2.cloudflarestorage.com/${bucket}/${encoded}`);
    if (!res.ok) throw new Error(`R2 ${res.status} for ${key}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  // Local development only. The ignore comments stop the build from bundling the whole project.
  const root = path.resolve(
    /*turbopackIgnore: true*/ process.env.LOCAL_STORAGE_DIR ?? path.join(process.cwd(), "..", "data", "storage"),
  );
  const full = path.resolve(/*turbopackIgnore: true*/ root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Key escapes the storage root");
  return new Uint8Array(await readFile(/*turbopackIgnore: true*/ full));
}
