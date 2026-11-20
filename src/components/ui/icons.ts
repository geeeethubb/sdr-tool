/**
 * Icon sizes and the one icon per meaning (docs/pilot/IMPLEMENTATION_PLAN.md B12, decision 10): 16-18 px lucide
 * outline icons, one cue per action. Text links keep the underline only; chevrons only on disclosures. Icon-only
 * buttons always carry an accessible name.
 */
import {
  ArrowLeft,
  BookOpenText,
  ChevronDown,
  CircleHelp,
  ClipboardPen,
  ExternalLink,
  FileText,
  Image,
  LoaderCircle,
  MapPin,
  Phone,
} from "lucide-react";

/** Default icon size (px). */
export const ICON = 16;
/** Large icon size (px): section headers, the primary action. */
export const ICON_LG = 18;

export const Icons = {
  site: MapPin,
  route: Phone,
  evidence: FileText,
  expand: ChevronDown,
  external: ExternalLink,
  back: ArrowLeft,
  loading: LoaderCircle,
  logOutcome: ClipboardPen,
  brief: BookOpenText,
  uncertain: CircleHelp,
  example: Image,
} as const;
