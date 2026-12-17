import { Pool } from "pg";
import { Repositories, UnitOfWork } from "../../application/ports/unit-of-work";
import { createPgRepositories } from "./pg-repositories";

// A simple database transaction
export class PgUnitOfWork implements UnitOfWork {
  constructor(private readonly pool: Pool) {}

  async run<T>(work: (repos: Repositories) => Promise<T>): Promise<T> {
    // All the queries of one transaction must travel on the same connection
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(createPgRepositories(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      // Anything that throws undoes every write made since BEGIN
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
