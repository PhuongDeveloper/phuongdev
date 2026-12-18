export const themes = {
  none: {
    label: 'Mặc định', summary: 'Giao diện gốc', color: '#e11d48', backdrop: '#151923',
    art: '', motionArt: '', detailArt: '', buttonArt: '', secondaryArt: '',
  },
  'black-friday': {
    label: 'Black Friday', summary: 'Túi mua sắm than chì và thẻ ánh vàng', color: '#f5c870', backdrop: '#22242b',
    art: 'friday-bags.svg', motionArt: '', detailArt: 'friday-tag.svg', buttonArt: 'friday-tag.svg', secondaryArt: '',
  },
  noel: {
    label: 'Noel', summary: 'Cây thông nhấp nháy, tuyết rơi và tuyết bám dưới nút', color: '#d5fae7', backdrop: '#143a30',
    art: 'noel-tree.webp', motionArt: 'noel-tree.gif', detailArt: 'noel-present.webp', buttonArt: 'noel-present.webp', secondaryArt: 'noel-snowflake.svg',
  },
  tet: {
    label: 'Tết Nguyên Đán', summary: 'Cây hoa hồng, cánh hoa rơi và sticker lì xì', color: '#ffe0a0', backdrop: '#6d1d32',
    art: 'tet-tree.webp', motionArt: 'tet-tree.gif', detailArt: '', buttonArt: 'tet-envelope.svg', secondaryArt: 'tet-blossom.svg',
  },
} as const;

export type ThemeId = keyof typeof themes;

export type CampaignSettings = {
  theme: ThemeId;
  effects_enabled: boolean;
};

export const defaultCampaignSettings: CampaignSettings = {
  theme: 'none',
  effects_enabled: true,
};

export type AnnouncementKind = 'event' | 'announcement';

export const announcementLabels: Record<AnnouncementKind, string> = {
  event: 'Sự kiện',
  announcement: 'Thông báo',
};

export type AnnouncementSlide = {
  id: string;
  kind: AnnouncementKind;
  title: string;
  body: string;
  banner_url: string;
};

export type AnnouncementFields = Omit<AnnouncementSlide, 'id'> & {
  is_published: boolean;
  starts_at: string | null;
  ends_at: string | null;
  priority: number;
};

export type AnnouncementRecord = AnnouncementFields & { id: string; created_at: string };

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.hasOwn(themes, value);
}

export function assetUrl(file: string) {
  return '/seasonal/' + file;
}

const noelOrnaments = ['stocking', 'candy', 'wreath', 'bells'] as const;

export function noelOrnamentAt(index: number) {
  return noelOrnaments[index % noelOrnaments.length];
}
