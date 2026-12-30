import type { SlackChannel } from "@/lib/slack/client";

/** A Slack channel picker (the public channels Slack lists), or a channel ID field when the list can't be read. */
export function ChannelField({ name, label, value, channels, optionalLabel }: { name: string; label: string; value: string | null; channels: SlackChannel[] | null; optionalLabel?: string }) {
  if (!channels) {
    return (
      <label className="field">
        <span>{label} (channel ID)</span>
        <input name={name} defaultValue={value ?? ""} placeholder="C0123456789" pattern="[CG][A-Z0-9]{6,}" />
      </label>
    );
  }
  const known = channels.some((c) => c.id === value);
  return (
    <label className="field">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ""}>
        <option value="">{optionalLabel ?? "Not set"}</option>
        {value && !known ? <option value={value}>{value} (not found in Slack)</option> : null}
        {channels.map((c) => (
          <option key={c.id} value={c.id}>
            #{c.name}
          </option>
        ))}
      </select>
    </label>
  );
}
