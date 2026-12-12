export interface Outcome {
  id: string;
  title: string;
  totalPoints: number;
  usersCount: number;
  odds: number;
  color?: string;
}

export interface PredictionPreset {
  id: string;
  streamer: string;
  game: string;
  title: string;
  context: string;
  outcomes: Outcome[];
  timeRemainingSeconds: number;
}

export interface AIAnalysisResult {
  decision: "BET" | "SKIP";
  selectedOutcomeId: string;
  selectedOutcomeTitle: string;
  estimatedWinProbability: number;
  confidenceScore: number;
  expectedValue: number;
  recommendedPoints: number;
  reasoningSummary: string;
  keyFactors: string[];
  riskWarning: string;
}

export interface PythonConfigOptions {
  model: string;
  riskTolerance: "conservative" | "balanced" | "aggressive";
  sizingMethod: "kelly" | "percentage" | "fixed";
  maxPointsCap: number;
  percentagePerBet: number;
  minEvThreshold: number;
  fallbackStrategy: "SKIP" | "SMART" | "MOST_VOTED";
  timeoutSeconds: number;
  useChatSentiment: boolean;
}
