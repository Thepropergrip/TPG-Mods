// Resolve names in the same statement as the audit insert, even in guarded batches.
function snapshot(value, kind) {
  if (value == null) return {sql: "?", args: [null]};
  const json = JSON.stringify(value);
  if (kind === "mod") return {sql: "?", args: [JSON.stringify({...value, modName:value.name})]};
  if (Array.isArray(value) && kind === "account") {
    return {
      sql: "(SELECT json_group_array(json_set(j.value,'$.modName',m.name)) FROM json_each(?) j LEFT JOIN portal_mods m ON m.id=coalesce(j.value->>'$.modId',j.value->>'$.mod_id'))",
      args: [json]
    };
  }
  if (value.modIds?.length) return {
    sql: "json_set(?, '$.modName', (SELECT group_concat(name, ', ') FROM (SELECT name FROM portal_mods WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name)))",
    args: [json, JSON.stringify(value.modIds)]
  };
  const id = value.modId ?? value.mod_id;
  if (typeof id !== "string" || !id) return {sql: "?", args: [json]};
  return {sql: "json_set(?, '$.modName', (SELECT name FROM portal_mods WHERE id=?))", args: [json,id]};
}

export function auditEntry(db, ctx, kind, action, subject, before, after, reason, guard="", params=[]) {
  const a = snapshot(before, kind), b = snapshot(after, kind);
  return db.prepare("INSERT INTO portal_audit(id,at,actor_id,actor_name,subject_id,subject_name,kind,action,ip,session_ref,before_json,after_json,reason) SELECT ?,?,?,?,?,?,?,?,?,?," +
      a.sql + "," + b.sql + ",?" + guard)
    .bind(crypto.randomUUID(),ctx.at || new Date().toISOString(),ctx.account?.id || null,ctx.account?.name || "Unknown",
      subject?.id || null,subject?.name || "",kind,action,ctx.ip,ctx.session?.audit_id || "",...a.args,...b.args,reason,...params);
}

export function historyRecord(row) {
  const before = JSON.parse(row.before_json), after = JSON.parse(row.after_json);
  const names = [before,after].flat().map(item => item?.modName).filter(Boolean);
  return {...row,before,after,modName:[...new Set(names)].join(" / "),before_json:undefined,after_json:undefined};
}
