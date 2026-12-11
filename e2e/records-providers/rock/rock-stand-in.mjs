// A stand-in for Rock held in memory, for checks that run without Windows. It
// follows what Rock's source says about the requests the seed and two42 make;
// it proves nothing about Rock itself, which only a run on a real install does.
import { READ_CONTROLLERS, ROCK_CLASS_NAMES, ROCK_GUIDS, ROLES } from "./fixtures.mjs";

export const STAND_IN_URL = "http://127.0.0.1:8080/";
export const STAND_IN_KEYS = { admin: "admin-key-0000", read: "read-key-1111", write: "write-key-2222" };
const KEYS = STAND_IN_KEYS;

// The properties Rock's models mark as required in a posted body.
const REQUIRED = {
  PhoneNumbers: ["IsSystem", "PersonId", "Number", "IsMessagingEnabled"],
  Locations: [],
  GroupLocations: ["Order"],
  WorkflowTypes: ["Name", "Order", "WorkTerm"],
  Attributes: ["IsSystem", "FieldTypeId", "Key", "Name", "Order", "IsGridColumn", "IsMultiValue", "IsRequired", "AllowSearch"],
  Auths: ["EntityTypeId", "Order", "Action", "AllowOrDeny", "SpecialRole"],
};

function splitTopLevel(text, word) {
  const parts = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === "(") depth++;
    else if (!quoted && c === ")") depth--;
    else if (!quoted && depth === 0 && text.startsWith(` ${word} `, i)) {
      parts.push(text.slice(start, i));
      start = i + word.length + 2;
      i = start - 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim());
}

function literal(text) {
  if (/^guid'.*'$/.test(text)) return text.slice(5, -1).toLowerCase();
  if (/^datetime'.*'$/.test(text)) return text.slice(9, -1);
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  if (text === "true" || text === "false") return text === "true";
  if (text === "null") return null;
  return Number(text);
}

// The few OData shapes the scripts and two42 send: comparisons joined by
// and/or, with parentheses.
function matches(row, filter) {
  // `or` binds loosest, so it is split first: `a or b and c` is not `(a or b) and c`.
  const any = splitTopLevel(filter, "or");
  if (any.length > 1) return any.some((part) => matches(row, part));
  const all = splitTopLevel(filter, "and");
  if (all.length > 1) return all.every((part) => matches(row, part));
  if (filter.startsWith("(") && filter.endsWith(")")) return matches(row, filter.slice(1, -1));
  const [, field, op, value] = /^(\w+) (eq|ne|ge|gt) (.+)$/.exec(filter) ?? [];
  if (!field) throw new Error(`The stand-in cannot read the filter ${filter}`);
  const stored = field === "Guid" ? String(row.Guid).toLowerCase() : (row[field] ?? null);
  const wanted = literal(value);
  if (op === "ge") return stored >= wanted;
  if (op === "gt") return stored > wanted;
  return op === "eq" ? stored === wanted : stored !== wanted;
}

function ordered(rows, orderby) {
  const keys = orderby.split(",").map((part) => {
    const [field, direction] = part.trim().split(" ");
    return { field, sign: direction === "desc" ? -1 : 1 };
  });
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return [...rows].sort((a, b) => keys.reduce((result, k) => result || k.sign * compare(a[k.field] ?? "", b[k.field] ?? ""), 0));
}

// `Child/Field` names a field of each row of an expanded list.
function selected(row, select) {
  const out = {};
  for (const name of select.split(",")) {
    const [field, inner] = name.split("/");
    if (!inner) out[field] = row[field] ?? null;
    else out[field] = (row[field] ?? []).map((child, i) => ({ ...(out[field]?.[i] ?? {}), [inner]: child[inner] ?? null }));
  }
  return out;
}

export function fakeRock({ firstId = 1, readCanWrite = false } = {}) {
  let nextId = firstId;
  let saves = 0;
  // Rock's ModifiedDateTime: local time, no zone, one tick later for each save.
  const savedAt = () => new Date(Date.UTC(2030, 0, 1, 12, 0, saves++)).toISOString().slice(0, 19);
  const tables = {};
  const insert = (table, row) => {
    const stored = { Id: nextId++, Guid: crypto.randomUUID(), ModifiedDateTime: savedAt(), ...row };
    (tables[table] ??= []).push(stored);
    return stored;
  };
  for (const guid of Object.values(ROCK_GUIDS.definedValues)) insert("DefinedValues", { Guid: guid.toLowerCase() });
  for (const guid of Object.values(ROCK_GUIDS.familyRoles)) insert("GroupTypeRoles", { Guid: guid.toLowerCase() });
  insert("FieldTypes", { Guid: ROCK_GUIDS.textFieldType.toLowerCase() });
  const entryAction = insert("RestActions", { Guid: ROCK_GUIDS.workflowEntryAction.toLowerCase() });
  const typesController = insert("RestControllers", { ClassName: ROCK_CLASS_NAMES.workflowTypesController });
  const readControllers = Object.fromEntries(
    READ_CONTROLLERS.map((className) => [className.split(".").pop().replace(/Controller$/, ""), insert("RestControllers", { ClassName: className }).Id]),
  );
  const entityTypes = Object.fromEntries(
    ["workflowEntity", "workflowTypeEntity", "restActionEntity", "restControllerEntity"].map((name) => [
      name,
      insert("EntityTypes", { Name: ROCK_CLASS_NAMES[name] }).Id,
    ]),
  );
  const readRole = insert("Groups", { Guid: ROLES.read.guid.toLowerCase(), Name: ROLES.read.name, IsSecurityRole: true });
  const writeRole = insert("Groups", { Guid: ROLES.write.guid.toLowerCase(), Name: ROLES.write.name, IsSecurityRole: true });
  for (const table of ["People", "GroupMembers", "PhoneNumbers", "Locations", "GroupLocations", "WorkflowTypes", "Attributes", "Auths", "Workflows", "AttributeValues"]) {
    tables[table] = [];
  }
  const childRole = () => tables.GroupTypeRoles.find((r) => r.Guid === ROCK_GUIDS.familyRoles.child.toLowerCase()).Id;

  // Rock reads permissions from a cache it rebuilds only when it restarts.
  let cachedAuths = [];
  const recycle = () => {
    cachedAuths = tables.Auths.map((a) => ({ ...a }));
  };
  const granted = (entityTypeId, entityId, action, role = writeRole) =>
    cachedAuths.some((a) => a.EntityTypeId === entityTypeId && a.EntityId === entityId && a.Action === action && a.AllowOrDeny === "A" && a.GroupId === role.Id);

  function allowed(who, method, path) {
    if (who === "admin") return true;
    if (who === "read") {
      if (readCanWrite) return true;
      const controllerId = readControllers[path.split("/")[1]];
      return method === "GET" && controllerId !== undefined && granted(entityTypes.restControllerEntity, controllerId, "View", readRole);
    }
    if (who === "write") {
      if (method === "POST" && path.startsWith("api/Workflows/WorkflowEntry/")) return granted(entityTypes.restActionEntity, entryAction.Id, "Edit");
      if (method === "GET" && path === "api/WorkflowTypes") return granted(entityTypes.restControllerEntity, typesController.Id, "View");
    }
    return false;
  }

  const families = (personId) => tables.GroupMembers.filter((m) => m.PersonId === personId && m.family);
  const view = (person) => {
    const [primary] = families(person.Id);
    return {
      ...person,
      PrimaryFamilyId: primary?.GroupId ?? null,
      AgeClassification: person.IsDeceased ? 0 : primary?.GroupRoleId === childRole() ? 2 : 1,
    };
  };
  const join = (personId, groupId, groupRoleId) =>
    insert("GroupMembers", { PersonId: personId, GroupId: groupId, GroupRoleId: groupRoleId, GroupMemberStatus: 1, IsArchived: false, family: true });
  const adultRole = () => tables.GroupTypeRoles.find((r) => r.Guid === ROCK_GUIDS.familyRoles.adult.toLowerCase()).Id;

  const json = (status, body) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: body === undefined ? {} : { "content-type": "application/json; charset=utf-8" },
    });

  async function fetcher(url, init) {
    const path = url.pathname.replace(/^\//, "");
    const query = Object.fromEntries(url.searchParams);
    const method = init.method;
    if (method === "GET" && path === "GetImage.ashx") {
      const has = tables.People.some((p) => p.PhotoId === Number(query.id));
      return new Response(has ? new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) : null, {
        status: has ? 200 : 404,
        headers: has ? { "content-type": "image/jpeg" } : {},
      });
    }
    const who = Object.keys(KEYS).find((name) => KEYS[name] === init.headers["Authorization-Token"]);
    if (!who || !allowed(who, method, path)) return json(401);
    const body = init.body === undefined ? null : typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    const [, table, ...rest] = path.split("/");

    if (method === "GET") {
      let rows = tables[table];
      if (!rows) return json(404);
      if (table === "People") rows = rows.filter((p) => query.includeDeceased === "true" || !p.IsDeceased).map(view);
      if (table === "Groups" && query.$expand === "GroupLocations") {
        rows = rows.map((g) => ({ ...g, GroupLocations: tables.GroupLocations.filter((l) => l.GroupId === g.Id) }));
      }
      if (query.$filter) rows = rows.filter((row) => matches(row, query.$filter));
      if (query.$orderby) rows = ordered(rows, query.$orderby);
      const skip = Number(query.$skip ?? 0);
      rows = rows.slice(skip, skip + Number(query.$top ?? rows.length));
      return json(200, query.$select ? rows.map((row) => selected(row, query.$select)) : rows);
    }

    if (method === "PATCH" && table === "GroupMembers") {
      const member = tables.GroupMembers.find((m) => m.Id === Number(rest[0]));
      if (!member) return json(404);
      if (body?.GroupMemberStatus !== undefined) member.GroupMemberStatus = body.GroupMemberStatus;
      return json(204);
    }

    if (table === "People" && rest[0] === "UpdatePersonProfilePhoto") {
      const person = tables.People.find((p) => p.Guid === query.personGuid);
      const isPng = body?.[0] === 0x89 && body?.[1] === 0x50 && body?.[2] === 0x4e && body?.[3] === 0x47;
      if (!person || !isPng) return json(200, "");
      person.PhotoId = nextId++;
      person.ModifiedDateTime = savedAt();
      return json(200, `/GetImage.ashx?id=${person.PhotoId}`);
    }
    if (table === "People" && rest[0] === "AddExistingPersonToFamily") {
      const personId = Number(query.personId);
      const familyId = Number(query.familyId);
      join(personId, familyId, Number(query.groupRoleId));
      if (query.removeFromOtherFamilies === "true") {
        tables.GroupMembers = tables.GroupMembers.filter((m) => !(m.family && m.PersonId === personId && m.GroupId !== familyId));
      }
      return json(201, personId);
    }
    if (table === "People") {
      if (!body) return json(500);
      if (body.IsSystem === undefined || body.Gender === undefined) return json(400);
      const twin = tables.People.find((p) => p.FirstName === body.FirstName && p.LastName === body.LastName && p.Email && p.Email === body.Email);
      if (twin && !rest.length) return json(200, twin.Id);
      const person = insert("People", { IsDeceased: false, PhotoId: null, ...body });
      const familyId = rest[0] === "AddNewPersonToFamily" ? Number(rest[1]) : insert("Groups", { Name: `${body.LastName} Family` }).Id;
      join(person.Id, familyId, rest.length ? Number(query.groupRoleId) : adultRole());
      return json(201, person.Id);
    }
    if (table === "Workflows" && rest[0] === "WorkflowEntry") {
      const type = tables.WorkflowTypes.find((t) => t.Id === Number(rest[1]));
      if (!type) return json(200, null);
      const workflow = insert("Workflows", { WorkflowTypeId: type.Id });
      for (const attribute of tables.Attributes.filter((a) => a.EntityTypeQualifierValue === String(type.Id))) {
        if (query[attribute.Key] !== undefined) insert("AttributeValues", { AttributeId: attribute.Id, EntityId: workflow.Id, Value: query[attribute.Key] });
      }
      return json(200, workflow);
    }
    if (REQUIRED[table]) {
      if (!body || REQUIRED[table].some((name) => body[name] === undefined)) return json(400);
      return json(201, insert(table, body).Id);
    }
    return json(404);
  }

  return { fetcher, recycle };
}

