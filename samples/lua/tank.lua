-- An example of a dissector in Lua, for a protocol that Wireshark doesn't know.
--
-- The sensors of an aquarium send their readings over UDP to port 7801:
--
--   0      2         3      4         6             8        9
--   | "AQ" | version | type | tank ID | temperature | length | name ... |
--
-- The numbers are big-endian. The temperature is signed, in 0.01 °C.

local tank = Proto("tank", "Aquarium Sensor Protocol")

local TYPES = { [1] = "Reading", [2] = "Alarm" }

local fields = {
  magic = ProtoField.string("tank.magic", "Magic"),
  version = ProtoField.uint8("tank.version", "Version"),
  type = ProtoField.uint8("tank.type", "Type", base.DEC, TYPES),
  id = ProtoField.uint16("tank.id", "Tank ID", base.DEC_HEX),
  temperature = ProtoField.double("tank.temperature", "Temperature"),
  name_length = ProtoField.uint8("tank.name_length", "Name length"),
  name = ProtoField.string("tank.name", "Name", base.UNICODE),
}
tank.fields = fields

local too_warm = ProtoExpert.new(
  "tank.too_warm", "The water is too warm",
  expert.group.PROTOCOL, expert.severity.WARN)
tank.experts = { too_warm }

tank.prefs.limit = Pref.uint("Warn above", 28, "In degrees Celsius")

function tank.dissector(buffer, pinfo, tree)
  if buffer:len() < 9 or buffer(0, 2):string() ~= "AQ" then return 0 end

  local type = buffer(3, 1):uint()
  local id = buffer(4, 2):uint()
  local temperature = buffer(6, 2):int() / 100
  local name_length = buffer(8, 1):uint()
  local name = buffer(9, name_length)

  pinfo.cols.protocol = "TANK"
  pinfo.cols.info = string.format("%s from tank %d: %.2f °C",
    TYPES[type] or "Unknown", id, temperature)

  local subtree = tree:add(tank, buffer(0, 9 + name_length))
  subtree:add(fields.magic, buffer(0, 2))
  subtree:add(fields.version, buffer(2, 1))
  subtree:add(fields.type, buffer(3, 1))
  subtree:add(fields.id, buffer(4, 2))
  local item = subtree:add(fields.temperature, buffer(6, 2), temperature)
  item:append_text(" °C")
  if temperature > tank.prefs.limit then item:add_proto_expert_info(too_warm) end
  subtree:add(fields.name_length, buffer(8, 1))
  subtree:add(fields.name, name, name:string(ENC_UTF_8))
  return 9 + name_length
end

DissectorTable.get("udp.port"):add(7801, tank)
