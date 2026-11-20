/**
 * The one way unconfirmed items are shown (decision 10, V10), on the facility page, the brief, a match row and Calls:
 * a group named UNCONFIRMED_GROUP holding one amber line, "Not confirmed: Bagging · Case packing", never grey dashed
 * "Bagging?" pills or a "?" after each item. The text comes from notConfirmedText (each item once, "?" dropped), so
 * the same items read the same on every screen. Nothing renders when there is nothing to name.
 */
import { UNCONFIRMED_GROUP } from "@/lib/client/vocabulary";
import { Uncertain } from "@/components/ui";
import { notConfirmedText } from "./facilityModel";

export function NotConfirmedLine({
  items,
  field,
  className,
  as: Tag = "p",
}: {
  /** A match's unconfirmed steps, or splitFacilityTags(...).unconfirmed. */
  items: readonly string[];
  /** data-field: "unconfirmed" for a match's steps, "unconfirmed-tags" for inferred tags. */
  field: "unconfirmed" | "unconfirmed-tags";
  className?: string;
  as?: "p" | "span" | "div";
}) {
  const text = notConfirmedText(items);
  if (!text) return null;
  return (
    <Tag className={className} role="group" aria-label={UNCONFIRMED_GROUP} data-field={field}>
      <Uncertain>{text}</Uncertain>
    </Tag>
  );
}
