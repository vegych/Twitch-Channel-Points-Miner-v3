/**
 * ИИ-советник по предикшнам.
 *
 * Два режима:
 *  1. OpenAI-совместимый API (OpenAI / OpenRouter / DeepSeek / Ollama / LM Studio)
 *     — включается, если задан AI_BASE_URL.
 *  2. Gemini (@google/genai) — если задан GEMINI_API_KEY.
 *
 * Советник НИЧЕГО не ставит сам: он возвращает рекомендацию, решение о ставке
 * принимает miner.ts с проверкой лимитов, окна и баланса.
 */

import { GoogleGenAI } from '@google/genai';
import { fetchWithProxy } from '../proxy';

export interface AdvisorOutcome {
  id: string;
  title: string;
  points: number;
  users: number;
  odds: number | null;
}

export interface AdvisorContext {
  channelLogin: string;
  game: string | null;
  title: string;
  balance: number;
  /** Реальный винрейт наших завершённых ставок по каналу (если уже есть). */
  betWinRate?: { winRate: number; won: number; lost: number } | null;
  outcomes: AdvisorOutcome[];
  chat: string[];
  secondsLeft: number;
  /** Сколько секунд прошло с открытия предикшна (для промпта). */
  elapsedSeconds?: number;
  /** Результат первого прохода — второй проход его уточняет. */
  previous?: { outcomeTitle: string; probability: number; confidence: number } | null;
}

export interface PredictionAdvice {
  decision: 'BET' | 'SKIP';
  outcomeId: string | null;
  probability: number;
  confidence: number;
  reason: string;
  factors: string[];
  model: string;
}

export interface AdvisorOptions {
  geminiApiKey?: string;
  geminiModel?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  minConfidence?: number;
}

const SYSTEM_PROMPT = `Ты — аналитик тотализатора Twitch Predictions.
Твоя задача — оценить РЕАЛЬНУЮ вероятность каждого исхода, а не повторить мнение чата.
Чат систематически переоценивает фаворитов и «мемные» исходы: толпа ставит эмоционально.
Учитывай: игровую ситуацию, тайминг, склонность стримера к рискованным решениям, размер пулов.
Если честного преимущества нет — выбирай SKIP. Плохая ставка хуже пропущенной.

Отвечай строго JSON без markdown и ровно с такими полями:
{
  "decision": "BET" или "SKIP",
  "outcomeId": "<id исхода из списка>",
  "probability": <число 0..1>,
  "confidence": <целое 0..100>,
  "reason": "<1-2 предложения по-русски>",
  "factors": ["<фактор>", "<фактор>"]
}
Не переименовывай поля: именно outcomeId, probability, confidence.`;

function composeSystemPrompt(extra?: string): string {
  const cleaned = String(extra ?? '').trim().slice(0, 4000);
  if (!cleaned) return SYSTEM_PROMPT;
  return `${SYSTEM_PROMPT}\n\nДополнительные инструкции от пользователя (соблюдай их, но не меняй формат JSON-ответа):\n${cleaned}`;
}

export class AiAdvisor {
  private readonly gemini: GoogleGenAI | null;
  private readonly cache = new Map<string, PredictionAdvice>();
  private activeModel: string | null = null;
  /** Последняя причина отказа модели — для лога «ИИ не ответил». */
  private lastError: string | null = null;
  /** Прокси-цепочка текущего запроса (аккаунт → назначение «ИИ»). */
  private proxyChain: Array<string | null> = [];

  get lastFailure(): string | null {
    return this.lastError;
  }

  constructor(private readonly options: AdvisorOptions = {}) {
    const key = options.geminiApiKey ?? process.env.GEMINI_API_KEY;
    this.gemini = !options.baseUrl && key
      ? new GoogleGenAI({
          apiKey: key,
          // SDK берёт fetch из опций: подменяем его на прокси-клиент.
          httpOptions: {
            fetch: ((input: any, init: any) =>
              fetchWithProxy(input, init ?? {}, this.proxyChain)) as any,
          },
        })
      : null;
  }

  get enabled(): boolean {
    return Boolean(this.options.baseUrl || this.gemini);
  }

  get modelName(): string {
    if (this.options.baseUrl) return this.options.model ?? process.env.AI_MODEL ?? 'gpt-4o-mini';
    return this.activeModel ?? this.options.geminiModel ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
  }

  async advise(
    context: AdvisorContext,
    cacheKey?: string,
    options: {
      timeoutMs?: number;
      proxyChain?: Array<string | null>;
      systemPrompt?: string;
    } = {},
  ): Promise<PredictionAdvice | null> {
    if (!this.enabled) return null;
    this.proxyChain = options.proxyChain ?? [];
    if (cacheKey) {
      const cached = this.cache.get(cacheKey);
      if (cached) return cached;
    }

    const prompt = buildPrompt(context);
    const systemPrompt = composeSystemPrompt(options.systemPrompt);
    // Бюджет должен укладываться в окно предикшна: на 60 с нельзя думать 30 с.
    const budget = options.timeoutMs ?? this.options.timeoutMs ?? 25_000;
    const timeout = Math.max(5000, Math.min(budget, context.secondsLeft * 1000 - 1500));

    try {
      const raw = await withTimeout(this.callModel(prompt, timeout, systemPrompt), timeout);
      const parsed = parseAdvice(raw);
      if (!parsed) return null;

      const advice: PredictionAdvice = { ...parsed, model: this.modelName };

      // Валидация: исход должен существовать, вероятность и уверенность — в диапазоне.
      if (!context.outcomes.some((o) => o.id === advice.outcomeId)) {
        advice.decision = 'SKIP';
        advice.outcomeId = null;
      }
      if (advice.decision === 'BET' && advice.confidence < (this.options.minConfidence ?? 0)) {
        advice.decision = 'SKIP';
        advice.outcomeId = null;
      }

      if (cacheKey) this.cache.set(cacheKey, advice);
      this.lastError = null;
      return advice;
    } catch (err) {
      this.lastError = (err as Error).message;
      console.warn(`[AI] советник недоступен: ${(err as Error).message}`);
      return null;
    }
  }

  private async callModel(prompt: string, timeout: number, systemPrompt = SYSTEM_PROMPT): Promise<string> {
    if (this.options.baseUrl) return this.callOpenAiCompatible(prompt, systemPrompt);

    // Один запрос на проход. Раньше здесь была гонка трёх моделей —
    // это втрое быстрее сжигало дневную квоту free tier.
    const configured =
      this.activeModel ?? this.options.geminiModel ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
    const candidates = [
      configured,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-latest',
    ].filter((model, index, all): model is string => Boolean(model) && all.indexOf(model) === index);

    const started = Date.now();
    let lastError = '';

    for (const model of candidates) {
      const remaining = timeout - (Date.now() - started);
      if (remaining < 2000) break;

      try {
        const response = await withTimeout(
          this.gemini!.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction: systemPrompt,
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
          Math.min(14_000, remaining),
        );

        const text = response.text ?? '';
        if (!text.trim()) throw new Error(`пустой ответ ${model}`);
        this.activeModel = model;
        return text;
      } catch (err) {
        const message = (err as Error).message;
        lastError = `${model}: ${message}`;
        // 429/квота: другие модели не помогут, не жжём остатки и выходим
        // на стратегию (и часовую паузу в miner.ts).
        if (/429|quota|RESOURCE_EXHAUSTED/i.test(message)) break;
      }
    }

    throw new Error(lastError.slice(0, 400) || 'ни одна модель Gemini не ответила');
  }

  private async callOpenAiCompatible(prompt: string, systemPrompt = SYSTEM_PROMPT): Promise<string> {
    const baseUrl = (this.options.baseUrl ?? process.env.AI_BASE_URL ?? '').replace(/\/+$/, '');
    const res = await fetchWithProxy(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.options.apiKey ?? process.env.AI_API_KEY
          ? { Authorization: `Bearer ${this.options.apiKey ?? process.env.AI_API_KEY}` }
          : {}),
      },
      body: JSON.stringify({
        model: this.modelName,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
      }),
    }, this.proxyChain);

    if (!res.ok) throw new Error(`AI ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    return data?.choices?.[0]?.message?.content ?? '';
  }
}

export class NullAdvisor {
  get enabled() {
    return false;
  }
  get lastFailure(): string | null {
    return null;
  }
  async advise(): Promise<PredictionAdvice | null> {
    return null;
  }
}

export function buildPrompt(context: AdvisorContext): string {
  const total = context.outcomes.reduce((sum, o) => sum + o.points, 0);
  const outcomes = context.outcomes
    .map((o) => {
      const share = total > 0 ? ((o.points / total) * 100).toFixed(1) : '0';
      const odds = o.odds ? `${o.odds.toFixed(2)}x` : 'н/д';
      return `- id="${o.id}" | "${o.title}" | пул ${o.points} (${share}%) | участников ${o.users} | выплата ${odds}`;
    })
    .join('\n');

  const elapsed = Math.max(0, Math.round(context.elapsedSeconds ?? 0));
  const chat = context.chat.length
    ? context.chat.join('\n')
    : '(чат с открытия предикшна молчит)';

  const previous = context.previous
    ? `\nПредыдущий анализ (несколько секунд назад): «${context.previous.outcomeTitle}», вероятность ${Math.round(
        context.previous.probability * 100,
      )}%, уверенность ${context.previous.confidence}%.
Это повторный проход: посмотри, изменился ли чат и обстановка. Можешь подтвердить, сменить исход или уйти в SKIP.\n`
    : '';

  const winRateLine = context.betWinRate
    ? `\nВинрейт наших ставок на этом канале: ${context.betWinRate.winRate}% (${context.betWinRate.won} побед / ${context.betWinRate.lost} поражений)`
    : '';

  return `Стример: ${context.channelLogin}
Категория: ${context.game ?? 'неизвестна'}
Вопрос предикшна: "${context.title}"
Предикшн открыт ${elapsed} секунд назад, до закрытия окна ${Math.max(0, Math.round(context.secondsLeft))} сек
Баланс зрителя: ${context.balance} баллов${winRateLine}

Исходы:
${outcomes}
${previous}
Чат с момента открытия предикшна (${context.chat.length} сообщений за ${elapsed} сек):
${chat}

Оцени реальные вероятности по всему обсуждению с начала предикшна. Если ставить невыгодно — SKIP.`;
}

export function parseAdvice(raw: string): Omit<PredictionAdvice, 'model'> | null {
  const text = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  let data: any;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }

  const pick = (keys: string[]): any => {
    for (const key of keys) {
      const value = data[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return undefined;
  };

  // Модель любит переименовывать поля (outcome_id, confidence: "HIGH", prediction).
  const decisionRaw = String(pick(['decision', 'action', 'verdict']) ?? '').toUpperCase();
  const outcomeIdRaw = pick([
    'outcomeId',
    'outcome_id',
    'selectedOutcomeId',
    'selected_outcome_id',
    'prediction',
    'outcome',
  ]);
  const outcomeId = typeof outcomeIdRaw === 'string' && outcomeIdRaw.trim() ? outcomeIdRaw.trim() : null;

  const decision: 'BET' | 'SKIP' =
    decisionRaw.startsWith('BET') || decisionRaw.startsWith('YES')
      ? 'BET'
      : decisionRaw === 'SKIP' || decisionRaw === 'NO'
        ? 'SKIP'
        : data.bet === true || (Boolean(outcomeId) && !decisionRaw)
          ? 'BET'
          : 'SKIP';

  let probability = Number(
    pick(['probability', 'estimatedWinProbability', 'estimated_win_probability', 'win_probability', 'p']),
  );

  // Иногда модель отдаёт таблицу вероятностей по всем исходам.
  if (!Number.isFinite(probability) && outcomeId) {
    const table = data.real_probabilities ?? data.probabilities ?? data.outcome_probabilities;
    if (table && typeof table === 'object') probability = Number(table[outcomeId]);
  }

  const confidenceRaw = pick(['confidence', 'confidenceScore', 'confidence_score', 'certainty']);
  let confidence = Number(confidenceRaw);
  if (!Number.isFinite(confidence)) {
    const scale: Record<string, number> = { LOW: 40, MEDIUM: 65, HIGH: 85, VERY_HIGH: 92, CRITICAL: 95 };
    confidence = scale[String(confidenceRaw ?? '').toUpperCase()] ?? 0;
  }
  // 0.85 вместо 85 — частая ошибка модели.
  if (confidence > 0 && confidence <= 1) confidence *= 100;

  // 85 вместо 0.85 для вероятности.
  if (Number.isFinite(probability) && probability > 1 && probability <= 100) probability /= 100;

  const reasonRaw = pick(['reason', 'reasoning', 'reasoningSummary', 'explanation', 'summary']);
  const factorsRaw = pick(['factors', 'keyFactors', 'key_factors']);

  return {
    decision,
    outcomeId,
    probability: clamp01(probability),
    confidence: Math.round(clamp(Number.isFinite(confidence) ? confidence : 0, 0, 100)),
    reason: typeof reasonRaw === 'string' ? reasonRaw.slice(0, 500) : '',
    factors: Array.isArray(factorsRaw) ? factorsRaw.slice(0, 6).map(String) : [],
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`таймаут ${ms} мс`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
