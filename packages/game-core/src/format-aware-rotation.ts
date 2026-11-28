import { MatchFormat, generateFixedPairMatches } from '@zzjl/contracts';
import { generateBalancedFreeRotation } from './balanced-rotation';
import { generateMixedDoublesRotation } from './mixed-rotation';
import type { GenerateRotationInput, RotationSchedule } from './rotation';

/** 根据比赛形式选择单打、普通双打或严格混双排阵器。 */
export function generateFormatAwareRotation(input: GenerateRotationInput): RotationSchedule {
  if (input.fixedPairs?.length) return {
    rounds: input.rounds ?? 10, recommendedRounds: 10,
    matches: generateFixedPairMatches({ format: input.format,
      players: input.participantIds.map((id) => ({ participantNumber: id, gender: input.participantGenders?.[id] ?? '' })),
      pairs: input.fixedPairs, courtCount: input.courtCount, rounds: input.rounds ?? 10, startRound: input.startRound, history: input.history?.map((m) => ({ ...m, courtNumber: 1, teamAPlayerIds: [...m.teamAPlayerIds], teamBPlayerIds: [...m.teamBPlayerIds] })),
    }),
  };
  return input.format === MatchFormat.MixedDoubles
    ? generateMixedDoublesRotation(input)
    : generateBalancedFreeRotation(input);
}
