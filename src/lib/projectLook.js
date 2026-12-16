import {
  Bot,
  BookOpen,
  Brush,
  Camera,
  Clapperboard,
  Code,
  Coffee,
  Cpu,
  Database,
  Flame,
  Gamepad2,
  Gem,
  Globe,
  Heart,
  Leaf,
  Lightbulb,
  Map as MapIcon,
  Megaphone,
  Mic,
  Music,
  Package,
  Palette,
  PenTool,
  Puzzle,
  Rocket,
  Shapes,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Star,
  Swords,
  Trophy,
  Wrench,
  Zap,
  Film,
} from 'lucide-react';
import { PROJECT_TYPES } from './constants';

/** Icons a manager can choose for a project (stored by key in `project.icon`). */
export const PROJECT_ICONS = {
  film: Film,
  clapperboard: Clapperboard,
  camera: Camera,
  gamepad: Gamepad2,
  swords: Swords,
  trophy: Trophy,
  globe: Globe,
  code: Code,
  smartphone: Smartphone,
  cpu: Cpu,
  database: Database,
  bot: Bot,
  rocket: Rocket,
  zap: Zap,
  flame: Flame,
  sparkles: Sparkles,
  star: Star,
  gem: Gem,
  palette: Palette,
  brush: Brush,
  pen: PenTool,
  music: Music,
  mic: Mic,
  megaphone: Megaphone,
  book: BookOpen,
  lightbulb: Lightbulb,
  puzzle: Puzzle,
  package: Package,
  bag: ShoppingBag,
  map: MapIcon,
  leaf: Leaf,
  heart: Heart,
  coffee: Coffee,
  wrench: Wrench,
  shapes: Shapes,
};

/** Colors a manager can choose for a project's icon and tab (`project.color`). */
export const PROJECT_COLORS = ['#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#ec4899', '#f43f5e', '#64748b'];

export const projectIconOf = (project) => PROJECT_ICONS[project?.icon] || PROJECT_TYPES[project?.type]?.icon || Shapes;
export const projectColorOf = (project) => (PROJECT_COLORS.includes(project?.color) ? project.color : null);

/** Class and style that tint an element in the project's color (its type's color unless one was chosen). */
export function projectTint(project) {
  const color = projectColorOf(project);
  return { className: color ? 'has-pc' : `type-${project?.type}`, style: color ? { '--pc': color } : undefined };
}
