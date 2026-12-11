import { DefaultNamingStrategy, Table } from 'typeorm';

/**
 * The hand-written migrations use explicit `uq_*` names for unique keys.
 * TypeORM's default one-to-one relation constraint is named `REL_<hash>`, so
 * override it to keep entity metadata aligned with the existing schema.
 */
export class DatabaseNamingStrategy extends DefaultNamingStrategy {
  override relationConstraintName(
    tableOrName: Table | string,
    columnNames: string[],
    where?: string,
  ): string {
    const tableName = this.getTableName(tableOrName).replaceAll('.', '_');
    const key = `uq_${tableName}_${[...columnNames].sort().join('_')}`;

    return where ? `${key}_${where}` : key;
  }
}
