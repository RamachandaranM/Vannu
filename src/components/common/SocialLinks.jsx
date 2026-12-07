import { HugeiconsIcon } from "@hugeicons/react";
import { Facebook01Icon, InstagramIcon, YoutubeIcon } from "@hugeicons/core-free-icons";
import { useStoreConfig } from "../../context/StoreConfigContext";

/* Renders only the social links the admin saved in Store Profile. An empty
   field means no icon at all — never a dead or placeholder link. */
const SOCIALS = [
  { key: "instagramUrl", label: "Instagram", icon: InstagramIcon },
  { key: "facebookUrl", label: "Facebook", icon: Facebook01Icon },
  { key: "youtubeUrl", label: "YouTube", icon: YoutubeIcon },
];

export default function SocialLinks({ className = "", size = 17 }) {
  const { config } = useStoreConfig();
  const links = SOCIALS
    .map((social) => ({ ...social, href: config[social.key] }))
    .filter((social) => social.href);

  if (!links.length) return null;

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {links.map(({ label, href, icon }) => (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${config.name || "Vannu"} on ${label}`}
          title={label}
          className="grid h-9 w-9 place-items-center rounded-full border border-border bg-surface-2 text-text-muted transition-colors hover:border-brand hover:text-brand"
        >
          <HugeiconsIcon icon={icon} size={size} strokeWidth={1.9} aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}
