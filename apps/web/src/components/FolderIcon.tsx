/**
 * 文件夹 40 个 Lucide 预设图标映射 + 颜色与图标定制弹窗
 */
import React, { useState } from 'react';
import {
  Baby, Bike, Book, Briefcase, Calculator, Camera, Car, Check, Code, Coffee,
  Dumbbell, FileText, Flag, FlaskConical, Folder as FolderBase, FolderHeart, Gamepad2,
  Gift, GraduationCap, Heart, HeartPulse, House, Laptop, Leaf, Lightbulb, MapPin,
  Music, Palette, PawPrint, Pen, PiggyBank, Pill, Plane, Rocket, Shirt, ShoppingCart,
  Star, Target, Trophy, Users, Utensils, Wallet, Wrench, X,
} from 'lucide-react';
import { FOLDER_COLORS, FOLDER_ICONS } from '@nub/core';
import { resolveFolderHex } from '../theme/engine';

const ICON_MAP: Record<string, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>> = {
  briefcase: Briefcase,
  'graduation-cap': GraduationCap,
  book: Book,
  pen: Pen,
  file: FileText,
  laptop: Laptop,
  code: Code,
  flask: FlaskConical,
  calculator: Calculator,
  lightbulb: Lightbulb,
  target: Target,
  house: House,
  cart: ShoppingCart,
  utensils: Utensils,
  coffee: Coffee,
  shirt: Shirt,
  baby: Baby,
  paw: PawPrint,
  heart: Heart,
  gift: Gift,
  dumbbell: Dumbbell,
  bike: Bike,
  'heart-pulse': HeartPulse,
  pill: Pill,
  wallet: Wallet,
  'piggy-bank': PiggyBank,
  plane: Plane,
  car: Car,
  'map-pin': MapPin,
  music: Music,
  camera: Camera,
  palette: Palette,
  gamepad: Gamepad2,
  star: Star,
  flag: Flag,
  rocket: Rocket,
  trophy: Trophy,
  wrench: Wrench,
  leaf: Leaf,
  users: Users,
};

export const FolderIcon: React.FC<{
  icon?: string | null;
  color?: string | null;
  shared?: boolean;
  size?: number;
  className?: string;
}> = ({ icon, color, shared, size = 18, className }) => {
  const hex = resolveFolderHex(color);
  const Comp = (icon && ICON_MAP[icon]) || (shared ? FolderHeart : FolderBase);
  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 ${className ?? ''}`}
      style={{ color: hex ?? 'var(--on-surface-variant)' }}
    >
      <Comp size={size} strokeWidth={1.8} />
    </span>
  );
};

export const FolderLookDialog: React.FC<{
  name: string;
  initialColor?: string | null;
  initialIcon?: string | null;
  onSave: (color: string | null, icon: string | null) => void;
  onClose: () => void;
}> = ({ name, initialColor, initialIcon, onSave, onClose }) => {
  const [color, setColor] = useState<string | null>(initialColor ?? null);
  const [icon, setIcon] = useState<string | null>(initialIcon ?? null);
  const [customOpen, setCustomOpen] = useState(Boolean(initialColor && initialColor.startsWith('#')));
  const [customHex, setCustomHex] = useState(initialColor?.startsWith('#') ? initialColor : '#2071f3');

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/35 backdrop-blur-[3px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[440px] max-h-[82vh] flex flex-col nub-animate-in overflow-hidden"
        style={{
          background: 'var(--group-bg)',
          borderRadius: 'var(--radius-dialog)',
          boxShadow: 'var(--shadow-3)',
          border: '1px solid var(--outline-variant)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--outline-variant)' }}>
          <h3 className="text-base font-semibold">颜色和图标</h3>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-[var(--hover-tint)] cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto nub-scroll">
          {/* 实时预览 */}
          <div
            className="flex items-center gap-3 px-4 py-3 rounded-xl"
            style={{ background: 'var(--surface-container)' }}
          >
            <FolderIcon icon={icon} color={color} size={24} />
            <span className="font-semibold text-base truncate">{name}</span>
          </div>

          {/* 颜色选择 */}
          <div>
            <div className="text-xs font-semibold mb-2.5" style={{ color: 'var(--on-surface-variant)' }}>
              颜色
            </div>
            <div className="grid grid-cols-8 gap-2.5">
              <button
                type="button"
                title="默认"
                onClick={() => {
                  setColor(null);
                  setCustomOpen(false);
                }}
                className="w-8 h-8 rounded-full border-2 flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                style={{
                  borderColor: color === null ? 'var(--primary)' : 'var(--outline-variant)',
                  background: 'transparent',
                }}
              >
                {color === null && <Check size={14} style={{ color: 'var(--primary)' }} />}
              </button>
              {FOLDER_COLORS.map((c) => {
                const selected = color === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    title={c.name}
                    onClick={() => {
                      setColor(c.id);
                      setCustomOpen(false);
                    }}
                    className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                    style={{
                      background: c.hex,
                      boxShadow: selected ? '0 0 0 2px var(--group-bg), 0 0 0 4px var(--primary)' : undefined,
                    }}
                  >
                    {selected && <Check size={14} className="text-white" strokeWidth={2.5} />}
                  </button>
                );
              })}
              <button
                type="button"
                title="自定义颜色"
                onClick={() => {
                  setCustomOpen((v) => !v);
                  setColor(customHex);
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                style={{
                  background: color?.startsWith('#')
                    ? color
                    : 'conic-gradient(#f52027, #f1a201, #05b047, #03b5e4, #5e44e6, #f43d99, #f52027)',
                  boxShadow: color?.startsWith('#') ? '0 0 0 2px var(--group-bg), 0 0 0 4px var(--primary)' : undefined,
                }}
              >
                {color?.startsWith('#') && <Check size={14} className="text-white" strokeWidth={2.5} />}
              </button>
            </div>
            {customOpen && (
              <div className="mt-3 flex items-center gap-3 p-3 rounded-xl" style={{ background: 'var(--surface-low)' }}>
                <input
                  type="color"
                  value={customHex}
                  onChange={(e) => {
                    setCustomHex(e.target.value);
                    setColor(e.target.value);
                  }}
                  className="w-10 h-8 rounded cursor-pointer border-0 bg-transparent"
                />
                <input
                  type="text"
                  value={customHex}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomHex(v);
                    if (/^#[0-9a-fA-F]{6}$/.test(v)) setColor(v.toLowerCase());
                  }}
                  className="px-2.5 py-1.5 text-sm rounded-lg font-mono w-28 border"
                  style={{ borderColor: 'var(--outline-variant)', background: 'var(--group-bg)' }}
                />
              </div>
            )}
          </div>

          {/* 40 图标选择 */}
          <div>
            <div className="text-xs font-semibold mb-2.5" style={{ color: 'var(--on-surface-variant)' }}>
              图标（40 种预设）
            </div>
            <div className="grid grid-cols-8 gap-1.5">
              <button
                type="button"
                title="默认文件夹"
                onClick={() => setIcon(null)}
                className="h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors"
                style={{
                  background: icon === null ? 'var(--secondary-container)' : 'transparent',
                }}
              >
                <FolderIcon icon={null} color={color} size={18} />
              </button>
              {FOLDER_ICONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  title={ic}
                  onClick={() => setIcon(ic)}
                  className="h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--hover-tint)]"
                  style={{
                    background: icon === ic ? 'var(--secondary-container)' : 'transparent',
                  }}
                >
                  <FolderIcon icon={ic} color={color} size={18} />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className="flex items-center justify-end gap-2 px-5 py-3.5 border-t"
          style={{ borderColor: 'var(--outline-variant)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium rounded-full hover:bg-[var(--hover-tint)] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(color, icon);
              onClose();
            }}
            className="px-5 py-2 text-sm font-medium rounded-full cursor-pointer"
            style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
};
