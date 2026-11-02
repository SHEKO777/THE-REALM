import {
  Castle,
  Clover,
  Flame,
  Handshake,
  Map as MapIcon,
  Medal,
  MessageSquare,
  Package,
  Crown,
  Telescope,
  ScrollText,
  Settings as SettingsIcon,
  Shield,
  Swords,
  Trophy,
  Truck,
  User,
  type LucideIcon,
} from "lucide-react";

export type NavEntry = {
  to: string;
  label: string;
  icon: LucideIcon;
};

// Single navigation model for desktop sidebar AND mobile bottom bar
// (amendment 5: responsive presentation, one logic system).
// Every entry points at a route that exists. Territory and Buildings remain
// server-side game systems with no standalone nav entry until the new map
// grows them.
export const NAV_SECTIONS: { title: string; entries: NavEntry[] }[] = [
  {
    title: "Command",
    entries: [
      { to: "/", label: "Overview", icon: Castle },
      { to: "/map", label: "World Map", icon: MapIcon },
      { to: "/character", label: "Character", icon: User },
      { to: "/heroes", label: "Heroes", icon: Crown },
      { to: "/scouting", label: "Scouting", icon: Telescope },
      { to: "/caravans", label: "Caravans", icon: Truck },
    ],
  },
  {
    title: "Realm",
    entries: [
      { to: "/army", label: "Army", icon: Shield },
      { to: "/battles", label: "Battles", icon: Swords },
      { to: "/quests", label: "Quests", icon: ScrollText },
      { to: "/achievements", label: "Achievements", icon: Medal },
    ],
  },
  {
    title: "World",
    entries: [
      { to: "/market", label: "Market", icon: Clover },
      { to: "/events", label: "Events", icon: Flame },
      { to: "/chat", label: "Chat", icon: MessageSquare },
      { to: "/inventory", label: "Inventory", icon: Package },
      { to: "/trading", label: "Trading", icon: Handshake },
      { to: "/alliances", label: "Alliances", icon: Swords },
      { to: "/rankings", label: "Rankings", icon: Trophy },
    ],
  },
  {
    title: "System",
    entries: [{ to: "/settings", label: "Settings", icon: SettingsIcon }],
  },
];

// Compact set for the mobile bottom bar: same entries, presentation only.
export const MOBILE_TABS = ["/", "/map", "/character", "/settings"];
