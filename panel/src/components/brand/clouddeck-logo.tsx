import type { ImgHTMLAttributes } from "react";
import { cn } from "@/components/ui/cn";

export interface CloudDeckLogoProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "size"> {
  /**
   * Width and height of the icon (in pixels or CSS length).
   * @default 24
   */
  size?: number | string;

  /**
   * If true, renders the logo beside the "CloudDeck" brand text and optional subtitle.
   * @default false
   */
  showText?: boolean;

  /**
   * Optional subtitle shown beneath "CloudDeck" when showText is true (e.g. "Hosting console").
   */
  subtitle?: string;

  /**
   * Additional classes for the text container when showText is true.
   */
  textClassName?: string;

  /**
   * Additional classes for the outer wrapper when showText is true.
   */
  containerClassName?: string;
}

export function CloudDeckLogo({
  size = 24,
  showText = false,
  subtitle,
  className,
  textClassName,
  containerClassName,
  ...imageProps
}: CloudDeckLogoProps) {
  const image = (
    <img
      src="/clouddeck-192.png"
      alt={showText || imageProps["aria-hidden"] ? "" : "CloudDeck"}
      width={size}
      height={size}
      className={cn("shrink-0", !showText && className)}
      {...imageProps}
    />
  );

  if (!showText) {
    return image;
  }

  return (
    <div className={cn("inline-flex items-center gap-2.5", containerClassName ?? className)}>
      {image}
      <div className={cn("grid min-w-0 leading-tight", textClassName)}>
        <span className="truncate font-medium  text-foreground">
          CloudDeck
        </span>
        {subtitle && (
          <span className="truncate text-[11px] text-muted-foreground">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}

export const CloudDeckMark = CloudDeckLogo;
