/**
 * Константы Twitch-клиента.
 *
 * Client-ID официального TV/Smart-TV клиента Twitch. Токены, выданные через
 * device flow, привязаны ИМЕННО к этому client_id — использовать их с web
 * Client-ID (kimne78kx3ncx6brgo4mv6wki5h1ko) нельзя, Twitch вернёт 401.
 */

export const TV_CLIENT_ID =
  process.env.TWITCH_CLIENT_ID || 'ue6666qo983tsx6so1t0vnawi233wa';

export const OAUTH_BASE = 'https://id.twitch.tv/oauth2';
export const HELIX_BASE = 'https://api.twitch.tv/helix';
export const GQL_URL = 'https://gql.twitch.tv/gql';
export const INTEGRITY_URL = 'https://gql.twitch.tv/integrity';
export const PUBSUB_URL = 'wss://pubsub-edge.twitch.tv/v1';

/**
 * Минимальный набор скоупов, который поддерживает TV-клиент.
 * user:read:email сюда не входит: TV-клиент его не выдаёт, и запрос
 * падает целиком с invalid_scope ещё до показа кода пользователю.
 */
export const DEVICE_SCOPES = (process.env.TWITCH_SCOPES || 'user:read:follows chat:read chat:edit')
  .split(/[\s,]+/)
  .filter(Boolean);

/**
 * sha256 persisted-query. Хеши взяты из рабочего TCPM (rdavydov v2),
 * а не придуманы: при ротации Twitch меняет именно их.
 */
export const PQ = {
  channelPoints: '7fe050e3761eb2cf258d70ee1a21cbd76fa8cf3d7e7b12fc437e7029d446b5e3',
  claimPoints: '46aaeebe02c99afdf4fc97c7c0cba964124bf6b0af229395f1f6d1feed05b3d0',
  makePrediction: 'b44682ecc88358817009f20e69d75081b1e58825bb40aa53d5dbadcc17c881d8',
  dropsClaim: 'a455deea71bdc9015b78eb49f4acfbce8baa7ccbedd28e549bb025bd0f751930',
  inventory: 'd86775d0ef16a63a33ad52e80eaff963b2d5b72fada7c991504a57496e1d8e4b',
  rewardList: '0b1471876d7647993731b9e3c6a13bf304c67fb31d07f06a945d42286ee377c4',
  dropsDashboard: '5a4da2ab3d5b47c9f9ce864e727b2cb346af1e3ea8b897fe8f704a97ff017619',
  campaignDetails: 'f6396f5ffdde867a8f6f6da18286e4baf02e5b98d14689a69b5af320a4c7b7b8',
  availableDrops: '9a62a09bce5b53e26e64a671e530bc599cb6aab1e5ba3cbd5d85966d3940716f',
  playback: '3093517e37e4f4cb48906155bcd894150aef92617939236d2508f3375ab732ce',
  playbackLegacy: 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9',
  joinRaid: 'c6a332a86d1087fbbb1a8623aa01bd1313d2386e7c63be60fdb2d1901f01a4ae',
  /** Прогресс кампаний по конкретному каналу (хеш обновлён Twitch 11.12.2026). */
  dropChannelProgress: '723272b344f9179ac5e7e14ac425b4f3438867c69a6634e061908e6c4ef60e66',
  /** Предыдущий хеш — на случай, если Twitch откатит. */
  dropChannelProgressLegacy: '3d9ce923899cbab5d7a8481da4e9918b1982a987bac68ac4347b5cf925a1d523',
} as const;

/** Старый хеш ChannelPointsContext — запасной, если Twitch откажет по основному. */
export const PQ_CHANNEL_POINTS_LEGACY =
  '1530a003a7d374b0380b79db0be0534f30ff46e61cffa2bc0e2468a909fbc024';

/** Обратная совместимость для остальных модулей. */
export const PQ_CHANNEL_POINTS = PQ.channelPoints;

/** Twitch не отдаёт больше ~100 логинов в одном users(logins:) запросе. */
export const GQL_USERS_CHUNK = 50;
