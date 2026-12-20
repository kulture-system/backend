import mongoose from 'mongoose';

/**
 * Register a model under `name`, replacing a copy that was compiled from an
 * older version of its schema.
 *
 * Mongoose keeps the first model compiled under a name for as long as the
 * server process lives. The development server outlives edits to a schema, so
 * after a field is added the running server still holds the model without it —
 * and because unknown fields are dropped on save, a form that sets the new
 * field answers "saved" while nothing is stored. Comparing the two schemas and
 * recompiling when they differ makes an edited schema take effect on the next
 * request, without restarting the server.
 *
 * In production a model is compiled once from the deployed schema, so there is
 * never an older copy to replace.
 */
export function defineModel<T>(name: string, schema: mongoose.Schema<T>): mongoose.Model<T> {
    const cached = mongoose.models[name] as mongoose.Model<T> | undefined;
    if (cached && shapeOf(cached.schema) !== shapeOf(schema)) mongoose.deleteModel(name);
    return (mongoose.models[name] as mongoose.Model<T> | undefined) ?? mongoose.model<T>(name, schema);
}

/**
 * What a schema stores: every field, its type, its allowed values, and the
 * same for nested documents. Two schemas with the same shape accept and drop
 * the same data. Defaults, validators and indexes are not compared.
 */
export function shapeOf(schema: mongoose.Schema): string {
    type Field = mongoose.SchemaType & { enumValues?: unknown[]; schema?: mongoose.Schema; embeddedSchemaType?: Field; caster?: Field };
    // Compiling a model adds the version key to its schema; it is not a field anyone edits.
    const versionKey = (schema as unknown as { options?: { versionKey?: unknown } }).options?.versionKey ?? '__v';
    const fields = Object.entries(schema.paths)
        .filter(([path]) => path !== versionKey)
        .map(([path, type]) => {
            const field = type as Field;
            // What a list holds: `embeddedSchemaType` in current Mongoose, `caster` before it.
            const item = field.embeddedSchemaType ?? field.caster;
            return [
                path,
                field.instance,
                field.enumValues?.length ? field.enumValues : null,
                item && typeof item === 'object' ? [item.instance ?? null, item.enumValues?.length ? item.enumValues : null] : null,
                field.schema ? shapeOf(field.schema) : null,
            ];
        });
    return JSON.stringify(fields.sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}
