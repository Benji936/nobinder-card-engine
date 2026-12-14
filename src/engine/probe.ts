// Lua instrumentation loaded through the public OCG_LoadScript API after utility.lua.
// It wraps a few Lua-visible functions and reports through Debug.Message; OCGCore itself is unmodified.
// Every report line is "NBP|<json>".
export const PROBE_LUA = String.raw`
local function enc(v)
  local t = type(v)
  if t == "number" then return string.format("%.0f", v) end
  if t == "boolean" then return tostring(v) end
  if t == "nil" then return "null" end
  if t == "string" then return '"' .. v:gsub('[%c"\\]', function(c) return string.format("\\u%04x", c:byte()) end) .. '"' end
  if t == "table" then
    local parts, isArr = {}, #v > 0
    if isArr then for _, x in ipairs(v) do parts[#parts + 1] = enc(x) end return "[" .. table.concat(parts, ",") .. "]" end
    for k, x in pairs(v) do parts[#parts + 1] = enc(tostring(k)) .. ":" .. enc(x) end
    return "{" .. table.concat(parts, ",") .. "}"
  end
  return '"' .. t .. '"'
end
local function emit(kind, data) data.k = kind Debug.Message("NBP|" .. enc(data)) end
local function try(f, ...) local ok, r = pcall(f, ...) if ok then return r end return nil end

-- engine constant tables, so the host decodes bitmasks with the scripts' own names
local consts = {}
for k, v in pairs(_G) do
  if type(v) == "number" and (k:match("^CATEGORY_") or k:match("^EFFECT_TYPE_") or k:match("^LOCATION_")
      or k:match("^HINTMSG_") or k:match("^REASON_") or k:match("^EFFECT_FLAG_") or k:match("^SUMMON_TYPE_")) then
    consts[k] = v
  end
end
emit("consts", { v = consts })

NBP_ON = false -- only report during the analysed card's lifecycle
-- test harness, off by default: force the analysed card's activation conditions true, and give each trigger/quick
-- effect an ignition clone so the engine offers it in Main Phase. Costs, targets and operations stay the script's own.
NBP_FORCE = false
NBP_HOME = 0
local ACTIVATABLE = EFFECT_TYPE_ACTIVATE | EFFECT_TYPE_IGNITION | EFFECT_TYPE_QUICK_O | EFFECT_TYPE_QUICK_F | EFFECT_TYPE_TRIGGER_O | EFFECT_TYPE_TRIGGER_F
local EVENTFUL = EFFECT_TYPE_QUICK_O | EFFECT_TYPE_QUICK_F | EFFECT_TYPE_TRIGGER_O | EFFECT_TYPE_TRIGGER_F
local function always() return true end
-- effect object -> registration index among the analysed card's effects (clones share their original's index).
-- Field ids are not used for this: they are not stable between registration and activation.
local IDX, nidx = setmetatable({}, { __mode = "k" }), 0
local regEffect = Card.RegisterEffect
Card.RegisterEffect = function(c, e, ...)
  local hadCondition = try(e.GetCondition, e) ~= nil
  local forced = NBP_ON and NBP_FORCE and (e:GetType() & ACTIVATABLE) ~= 0
  if forced then
    e:SetCondition(always)
    -- a Spell/Trap activation on an event (e.g. Mirror Force) becomes a free-chain activation
    if (e:GetType() & EFFECT_TYPE_ACTIVATE) ~= 0 then e:SetCode(EVENT_FREE_CHAIN) end
  end
  local r = regEffect(c, e, ...)
  if forced and (e:GetType() & EVENTFUL) ~= 0 then
    local e2 = e:Clone()
    e2:SetType(EFFECT_TYPE_IGNITION)
    e2:SetCode(0)
    local range = try(e.GetRange, e) or 0
    e2:SetRange(range ~= 0 and range or NBP_HOME)
    regEffect(c, e2, ...)
    IDX[e2] = nidx
  end
  if NBP_ON then
    IDX[e] = nidx
    nidx = nidx + 1
    local cl, cm = try(e.GetCountLimit, e)
    emit("effect", {
      card = c:GetOriginalCode(), id = try(e.GetFieldID, e), type = e:GetType(), code = e:GetCode(),
      category = e:GetCategory(), range = try(e.GetRange, e) or 0, property = try(e.GetProperty, e) or 0,
      description = try(e.GetDescription, e) or 0, countLimit = cl, countLimitCode = cm,
      hasCondition = hadCondition, hasCost = try(e.GetCost, e) ~= nil,
      hasTarget = try(e.GetTarget, e) ~= nil, hasOperation = try(e.GetOperation, e) ~= nil,
      value = (type(try(e.GetValue, e)) == "number") and e:GetValue() or nil,
    })
  end
  return r
end

local function opInfo(kind, orig)
  return function(ch, cat, g, count, p, param, ...)
    local codes = {}
    if g then
      if type(g) == "userdata" and g.GetFirst then for tc in aux.Next(g) do codes[#codes + 1] = tc:GetCode() end
      elseif type(g) == "userdata" then codes[1] = g:GetCode() end
    end
    local te = try(Duel.GetChainInfo, ch, CHAININFO_TRIGGERING_EFFECT)
    emit(kind, { category = cat, count = count or 0, player = p or 0, param = param or 0, cards = codes,
      effect = te and IDX[te] or nil, owner = te and te:GetHandler():GetOriginalCode() or nil })
    return orig(ch, cat, g, count, p, param, ...)
  end
end
Duel.SetOperationInfo = opInfo("opinfo", Duel.SetOperationInfo)
if Duel.SetPossibleOperationInfo then Duel.SetPossibleOperationInfo = opInfo("possibleopinfo", Duel.SetPossibleOperationInfo) end
`;

export interface ProbeEffect {
  card: number; id: number | null; type: number; code: number; category: number; range: number; property: number;
  description: number; countLimit: number | null; countLimitCode: number | null;
  hasCondition: boolean; hasCost: boolean; hasTarget: boolean; hasOperation: boolean; value?: number;
}
export interface ProbeOpInfo { category: number; count: number; player: number; param: number; cards: number[]; effect?: number; owner?: number }

export function parseProbe(lines: string[]) {
  const out = { consts: {} as Record<string, number>, effects: [] as ProbeEffect[], opinfo: [] as (ProbeOpInfo & { possible: boolean })[] };
  for (const l of lines) {
    if (!l.startsWith("NBP|")) continue;
    const d = JSON.parse(l.slice(4));
    if (d.k === "consts") Object.assign(out.consts, d.v);
    else if (d.k === "effect") out.effects.push(d);
    else if (d.k === "opinfo" || d.k === "possibleopinfo") out.opinfo.push({ ...d, possible: d.k === "possibleopinfo" });
  }
  return out;
}

/** Decode a bitmask into constant names with the given prefix, using the engine's own constants. */
export function flags(consts: Record<string, number>, prefix: string, mask: number): string[] {
  if (!mask) return [];
  const m = BigInt(mask); // categories exceed 32 bits, so no JS bitwise ops here
  return Object.entries(consts)
    .filter(([k, v]) => { const b = BigInt(v); return k.startsWith(prefix) && !k.includes("REASON_") && b > 0n && (b & (b - 1n)) === 0n && (m & b) === b; })
    .map(([k]) => k.slice(prefix.length));
}
