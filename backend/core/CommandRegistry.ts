import type {
  BuildStructurePayload,
  CommandUnitPayload,
  FireArtilleryPayload,
  ICommandHandler,
  ISectorRoomEngine,
  PlaceLinePayload,
  ProduceUnitPayload,
  RepairSectorPayload,
  SectorAccuracyTier,
  SectorCommandPacket,
  SectorCommandType,
  UseEmpPayload,
} from '../types';

const VALID_TIERS = new Set<SectorAccuracyTier>(['PERFECT', 'GOOD', 'MISS']);
const VALID_STRUCTURES = new Set(['airport', 'barracks', 'naval-yard', 'aa-turret']);
const VALID_AIR_IDS = new Set(['f-15', 'f-22', 'f-35']);
const VALID_GROUND_IDS = new Set(['infantry-squad']);
const VALID_NAVAL_IDS = new Set(['carrier', 'transporter', 'aa-frigate', 'warship']);
const VALID_TARGET_KINDS = new Set([
  'point',
  'ship',
  'subSector',
  'beach',
  'squad',
  'structure',
  'airport',
]);
const WORLD_MAX_COORD = 2048;

const REQUIRED_PAYLOAD_FIELDS: Partial<Record<SectorCommandType, ReadonlyArray<string>>> = {
  PLACE_LINE: ['subSectorId', 'segmentId', 'accuracyTier'],
  FIRE_ARTILLERY: ['targetX', 'targetY', 'targetSubSectorId'],
  REPAIR_SECTOR: ['subSectorId'],
  BUILD_STRUCTURE: ['structureType', 'x', 'y'],
  PRODUCE_UNIT: ['unitDomain', 'unitId'],
  COMMAND_UNIT: ['unitKind', 'unitId', 'targetX', 'targetY'],
};

/**
 * GoF Command + Pass-Through Registry Pattern (Open/Closed Principle) for SECTOR DROP.
 * Validates and routes discrete commands (`PLACE_LINE`, `FIRE_ARTILLERY`, `REPAIR_SECTOR`, `USE_EMP`)
 * without hardcoded switch blocks in the transport or room loop.
 */
export class CommandRegistry {
  private readonly handlers = new Map<SectorCommandType, ICommandHandler>();

  constructor() {
    this.registerDefaultHandlers();
  }

  public register(handler: ICommandHandler): this {
    this.handlers.set(handler.commandType, handler);
    return this;
  }

  public getHandler(type: SectorCommandType): ICommandHandler | undefined {
    return this.handlers.get(type);
  }

  public validatePacket(packet: SectorCommandPacket): SectorCommandPacket | null {
    if (!packet || !packet.type || !packet.senderSlot || !packet.payload || typeof packet.payload !== 'object') {
      return null;
    }

    const payloadRecord = packet.payload as Record<string, unknown>;
    const requiredFields = REQUIRED_PAYLOAD_FIELDS[packet.type];
    if (requiredFields) {
      for (const field of requiredFields) {
        const val = payloadRecord[field];
        if (val === undefined || val === null || val === '') {
          return null;
        }
      }
    }

    const handler = this.handlers.get(packet.type);
    if (!handler) {
      return null;
    }
    return handler.validate(packet);
  }

  public executePacket(
    packet: SectorCommandPacket,
    engine: ISectorRoomEngine
  ): { accepted: boolean; error?: string } {
    const validated = this.validatePacket(packet);
    if (!validated) {
      return { accepted: false, error: 'Malformed or unsupported command payload.' };
    }
    const handler = this.handlers.get(validated.type);
    if (!handler) {
      return { accepted: false, error: `Unregistered command: ${validated.type}` };
    }
    return handler.execute(validated, engine);
  }

  private registerDefaultHandlers(): void {
    this.register({
      commandType: 'PLACE_LINE',
      validate: (pkt) => {
        const raw = pkt.payload as Partial<PlaceLinePayload>;
        const tier = String(raw.accuracyTier || '').toUpperCase().trim() as SectorAccuracyTier;
        if (typeof raw.subSectorId !== 'string' || !raw.subSectorId.trim()) return null;
        if (
          typeof raw.segmentId !== 'number' &&
          typeof raw.segmentId !== 'string'
        ) {
          return null;
        }
        if (!VALID_TIERS.has(tier)) return null;
        const accuracyPct =
          typeof raw.accuracyPct === 'number' && Number.isFinite(raw.accuracyPct)
            ? Math.max(0, Math.min(100, raw.accuracyPct))
            : undefined;
        return {
          ...pkt,
          payload: {
            subSectorId: raw.subSectorId.trim(),
            segmentId: raw.segmentId,
            accuracyTier: tier,
            accuracyPct,
          },
        };
      },
      execute: (pkt, engine) =>
        engine.placeBorderLineFromCommand(pkt.senderSlot, pkt.payload as PlaceLinePayload),
    });

    this.register({
      commandType: 'FIRE_ARTILLERY',
      validate: (pkt) => {
        const raw = pkt.payload as Partial<FireArtilleryPayload>;
        if (
          typeof raw.targetX !== 'number' ||
          !Number.isFinite(raw.targetX) ||
          typeof raw.targetY !== 'number' ||
          !Number.isFinite(raw.targetY) ||
          typeof raw.targetSubSectorId !== 'string' ||
          !raw.targetSubSectorId.trim()
        ) {
          return null;
        }
        return {
          ...pkt,
          payload: {
            targetX: raw.targetX,
            targetY: raw.targetY,
            targetSubSectorId: raw.targetSubSectorId.trim(),
          },
        };
      },
      execute: (pkt, engine) =>
        engine.fireArtilleryFromCommand(pkt.senderSlot, pkt.payload as FireArtilleryPayload),
    });

    this.register({
      commandType: 'REPAIR_SECTOR',
      validate: (pkt) => {
        const raw = pkt.payload as Partial<RepairSectorPayload>;
        if (typeof raw.subSectorId !== 'string' || !raw.subSectorId.trim()) return null;
        return {
          ...pkt,
          payload: {
            subSectorId: raw.subSectorId.trim(),
          },
        };
      },
      execute: (pkt, engine) =>
        engine.repairSectorFromCommand(pkt.senderSlot, pkt.payload as RepairSectorPayload),
    });

    this.register({
      commandType: 'USE_EMP',
      validate: (pkt) => {
        const raw = (pkt.payload ?? {}) as Partial<UseEmpPayload>;
        const targetFactionId =
          typeof raw.targetFactionId === 'string' && raw.targetFactionId.trim()
            ? raw.targetFactionId.trim()
            : undefined;
        return {
          ...pkt,
          payload: {
            targetFactionId,
          },
        };
      },
      execute: (pkt, engine) =>
        engine.useEmpFromCommand(pkt.senderSlot, pkt.payload as UseEmpPayload),
    });

    this.register({
      commandType: 'BUILD_STRUCTURE',
      validate: (pkt) => {
        const raw = pkt.payload as Partial<BuildStructurePayload>;
        if (typeof raw.structureType !== 'string' || !VALID_STRUCTURES.has(raw.structureType)) {
          return null;
        }
        if (
          typeof raw.x !== 'number' ||
          !Number.isFinite(raw.x) ||
          typeof raw.y !== 'number' ||
          !Number.isFinite(raw.y) ||
          raw.x < 0 ||
          raw.x > WORLD_MAX_COORD ||
          raw.y < 0 ||
          raw.y > WORLD_MAX_COORD
        ) {
          return null;
        }
        return {
          ...pkt,
          payload: {
            structureType: raw.structureType,
            x: raw.x,
            y: raw.y,
          },
        };
      },
      execute: (pkt, engine) =>
        engine.buildStructureFromCommand(pkt.senderSlot, pkt.payload as BuildStructurePayload),
    });

    this.register({
      commandType: 'PRODUCE_UNIT',
      validate: (pkt) => {
        const raw = pkt.payload as Partial<ProduceUnitPayload>;
        const domain = raw.unitDomain;
        const unitId = String(raw.unitId ?? '');
        const valid =
          (domain === 'air' && VALID_AIR_IDS.has(unitId)) ||
          (domain === 'ground' && VALID_GROUND_IDS.has(unitId)) ||
          (domain === 'naval' && VALID_NAVAL_IDS.has(unitId));
        if (!valid) return null;
        const targetSubSectorId =
          typeof raw.targetSubSectorId === 'string' && raw.targetSubSectorId.trim()
            ? raw.targetSubSectorId.trim()
            : undefined;
        return {
          ...pkt,
          payload: {
            unitDomain: domain,
            unitId: unitId as ProduceUnitPayload['unitId'],
            targetSubSectorId,
          },
        };
      },
      execute: (pkt, engine) =>
        engine.produceUnitFromCommand(pkt.senderSlot, pkt.payload as ProduceUnitPayload),
    });

    this.register({
      commandType: 'COMMAND_UNIT',
      validate: (pkt) => {
        const raw = pkt.payload as Partial<CommandUnitPayload>;
        if (raw.unitKind !== 'ground' && raw.unitKind !== 'naval') return null;
        if (typeof raw.unitId !== 'string' || !raw.unitId.trim()) return null;
        if (
          typeof raw.targetX !== 'number' ||
          !Number.isFinite(raw.targetX) ||
          typeof raw.targetY !== 'number' ||
          !Number.isFinite(raw.targetY) ||
          raw.targetX < 0 ||
          raw.targetX > WORLD_MAX_COORD ||
          raw.targetY < 0 ||
          raw.targetY > WORLD_MAX_COORD
        ) {
          return null;
        }
        const targetKind =
          typeof raw.targetKind === 'string' && VALID_TARGET_KINDS.has(raw.targetKind)
            ? raw.targetKind
            : undefined;
        const targetEntityId =
          typeof raw.targetEntityId === 'string' && raw.targetEntityId.trim()
            ? raw.targetEntityId.trim()
            : undefined;
        return {
          ...pkt,
          payload: {
            unitKind: raw.unitKind,
            unitId: raw.unitId.trim(),
            targetX: raw.targetX,
            targetY: raw.targetY,
            targetEntityId,
            targetKind,
          },
        };
      },
      execute: (pkt, engine) =>
        engine.commandUnitFromCommand(pkt.senderSlot, pkt.payload as CommandUnitPayload),
    });
  }
}

export const defaultCommandRegistry = new CommandRegistry();
