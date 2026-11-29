import {
  IconBank,
  IconCard,
  IconCash,
  IconChart,
  IconCircleUsers,
  IconPhone,
  IconPiggy,
  IconWallet,
} from "./icons";

/** Icône et couleur de chaque type de compte. */
export const ACCOUNT_STYLES: Record<string, { Icon: typeof IconBank; tone: string }> = {
  checking: { Icon: IconBank, tone: "" },
  savings: { Icon: IconPiggy, tone: "gold" },
  credit: { Icon: IconCard, tone: "expense" },
  cash: { Icon: IconCash, tone: "income" },
  investment: { Icon: IconChart, tone: "ai" },
  mobile_wallet: { Icon: IconPhone, tone: "" },
  daret: { Icon: IconCircleUsers, tone: "gold" },
  other: { Icon: IconWallet, tone: "" },
};

export function AccountIcon({ type }: { type: string }) {
  const { Icon, tone } = ACCOUNT_STYLES[type] ?? ACCOUNT_STYLES.other;
  return <span className={`chip-icon ${tone}`}><Icon /></span>;
}
