export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;
export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;

export const AVATARS = [
  { id: 'fox', emoji: '🦊', name: '闪电狐' },
  { id: 'panda', emoji: '🐼', name: '滚滚熊' },
  { id: 'frog', emoji: '🐸', name: '弹跳蛙' },
  { id: 'cat', emoji: '🐱', name: '橘猫王' },
  { id: 'dog', emoji: '🐶', name: '冲锋柴' },
  { id: 'rabbit', emoji: '🐰', name: '疾风兔' },
  { id: 'penguin', emoji: '🐧', name: '滑冰鹅' },
  { id: 'dino', emoji: '🦖', name: '暴走龙' },
];

export const COLORS = [
  { id: 'coral', hex: '#ff595e', light: '#ff8a8e', name: '烈焰红' },
  { id: 'amber', hex: '#ff9f1c', light: '#ffbf69', name: '活力橙' },
  { id: 'gold', hex: '#ffd166', light: '#ffe39f', name: '冠军黄' },
  { id: 'mint', hex: '#2ec4b6', light: '#6ee0d5', name: '薄荷青' },
  { id: 'sky', hex: '#1982c4', light: '#5cb3eb', name: '晴空蓝' },
  { id: 'grape', hex: '#8338ec', light: '#b17df7', name: '闪电紫' },
  { id: 'pink', hex: '#ff4d94', light: '#ff8ec0', name: '甜心粉' },
  { id: 'lime', hex: '#65b841', light: '#95d976', name: '草坪绿' },
];

export const EMOTES = ['😂', '🔥', '🍌', '💣', '🎉', '😱'];

export const BOT_NAMES = [
  '铁头小胖', '香蕉终结者', '滑铲大师', '摸鱼冠军',
  '弹簧腿阿强', '甩锅侠', '涡轮鸭鸭', '快乐风男',
  '滚木克星', '暴走番茄', '闪电蜗牛', '冠军预备役',
];

export const PLACEMENT_POINTS = [100, 75, 55, 40, 30, 20, 15, 10];

export const EVENTS = [
  {
    id: 'hurdle_dash',
    name: '香蕉跨栏冲刺',
    shortName: '跨栏冲刺',
    icon: '🏃',
    accent: '#ff6b35',
    duration: 42,
    worldWidth: 3600,
    worldHeight: 540,
    viewportWidth: 960,
    viewportHeight: 540,
    tagline: '狂奔 3600 米！跳跨栏、踩加速、扔香蕉皮坑爆后排！',
    controls: 'WASD/方向键 移动 · 空格 跳跃跨栏 · Shift/K 冲刺或用道具',
    tips: '跳过跨栏触发小加速，礼盒可开出香蕉皮、火箭或冲击波！',
  },
  {
    id: 'wobbly_sumo',
    name: '摇晃浮台相扑',
    shortName: '浮台相扑',
    icon: '🥊',
    accent: '#e63946',
    duration: 45,
    worldWidth: 960,
    worldHeight: 620,
    viewportWidth: 960,
    viewportHeight: 620,
    tagline: '浮台不断缩小！用铁头冲撞把对手统统怼进水里！',
    controls: 'WASD/方向键 走位 · 空格/Shift 铁头猛撞',
    tips: '吃巨无霸辣椒变大加击退力，小心随机滚过的捣乱保龄球！',
  },
  {
    id: 'bomb_tag',
    name: '烫手炸弹乱斗',
    shortName: '烫手炸弹',
    icon: '💣',
    accent: '#f77f00',
    duration: 50,
    worldWidth: 960,
    worldHeight: 600,
    viewportWidth: 960,
    viewportHeight: 600,
    tagline: '头顶炸弹疯狂甩锅！倒计时归零就会原地起飞！',
    controls: 'WASD/方向键 逃跑/追击 · 空格/Shift 冲刺飞扑',
    tips: '四角蹦床能让你瞬间弹飞逃生，持弹者有速度加成！',
  },
  {
    id: 'chaos_soccer',
    name: '疯狂多球抢夺',
    shortName: '多球抢夺',
    icon: '⚽',
    accent: '#2a9d8f',
    duration: 45,
    worldWidth: 960,
    worldHeight: 620,
    viewportWidth: 960,
    viewportHeight: 620,
    tagline: '抢金球进自家门！把炸弹球踢进对手门扣分！',
    controls: 'WASD/方向键 带球 · 空格/Shift 强力射门/抢断撞人',
    tips: '⚽ 普通球 +1 分 · 🌟 金球 +3 分 · 💣 炸弹球 -2 分！',
  },
  {
    id: 'sweeper_wipeout',
    name: '滚木大扫荡',
    shortName: '滚木扫荡',
    icon: '🎯',
    accent: '#8338ec',
    duration: 45,
    worldWidth: 960,
    worldHeight: 620,
    viewportWidth: 960,
    viewportHeight: 620,
    tagline: '看准横扫大滚木跳起来！别被扫下高空，顺手抢金币！',
    controls: 'WASD/方向键 走位 · 空格 起跳躲红杆 · Shift 推人冲刺',
    tips: '红杆低扫可跳躲，紫杆高位需走位避让，横杆还会突然反转！',
  },
];

export const EVENT_MAP = Object.fromEntries(EVENTS.map(ev => [ev.id, ev]));

export const PRESET_MODES = [
  { id: 'full5', label: '全能 5 项大奖赛', eventIds: EVENTS.map(e => e.id) },
  { id: 'quick3', label: '极速 3 项派对', eventIds: ['hurdle_dash', 'wobbly_sumo', 'sweeper_wipeout'] },
  { id: 'chaos3', label: '互坑 3 项乱斗', eventIds: ['bomb_tag', 'chaos_soccer', 'wobbly_sumo'] },
];

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

export function normalize(x, y) {
  const len = Math.hypot(x, y);
  if (len < 1e-6) return { x: 0, y: 0, len: 0 };
  return { x: x / len, y: y / len, len };
}

export function getAvatarMeta(id) {
  return AVATARS.find(a => a.id === id) || AVATARS[0];
}

export function getColorMeta(id) {
  return COLORS.find(c => c.id === id) || COLORS[0];
}

export function sanitizeName(raw, fallback = '运动小将') {
  const s = String(raw ?? '').trim().replace(/[\p{C}]/gu, '');
  if (!s) return fallback;
  return [...s].slice(0, 12).join('');
}
