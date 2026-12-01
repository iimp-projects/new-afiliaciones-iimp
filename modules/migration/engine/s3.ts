/**
 * Inventario S3 READ-ONLY para la reconciliación documental.
 */

import {
  ListObjectsV2Command,
  S3Client,
  type _Object,
} from "@aws-sdk/client-s3";
import { fromIni } from "@aws-sdk/credential-provider-ini";

export interface S3Inventory {
  /** Basenames (minúsculas) presentes bajo el prefijo legacy. */
  basenames(): Promise<Set<string>>;
  /** Total de bytes de los objetos listados. */
  totalBytes(): Promise<number>;
}

export class S3ListInventory implements S3Inventory {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  /**
   * Usa una identidad AWS explícita (perfil) independiente de las credenciales
   * que `@prisma/client` pueda inyectar desde `.env`.
   */
  constructor(region: string, bucket: string, prefix: string, profile: string) {
    this.client = new S3Client({
      region,
      credentials: profile ? fromIni({ profile }) : undefined,
    });
    this.bucket = bucket;
    this.prefix = prefix;
  }

  private async listObjects(): Promise<_Object[]> {
    const objects: _Object[] = [];
    let continuationToken: string | undefined;
    do {
      const command = new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: this.prefix,
        ContinuationToken: continuationToken,
      });
      const response = await this.client.send(command);
      if (response.Contents) objects.push(...response.Contents);
      continuationToken = response.NextContinuationToken;
    } while (continuationToken);
    return objects;
  }

  async basenames(): Promise<Set<string>> {
    const objects = await this.listObjects();
    const result = new Set<string>();
    for (const object of objects) {
      const key = object.Key;
      if (!key) continue;
      const base = key.split("/").pop();
      if (base) result.add(base.toLowerCase());
    }
    return result;
  }

  async totalBytes(): Promise<number> {
    const objects = await this.listObjects();
    return objects.reduce((sum, object) => sum + (object.Size ?? 0), 0);
  }
}
