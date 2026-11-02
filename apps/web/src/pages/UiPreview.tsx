import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { FormField, Input } from "@/components/ui/Input";
import { ResourceChip } from "@/components/ui/ResourceChip";
import { EmptyState, ErrorState, LoadingState, WarningNote } from "@/components/ui/States";

// Development-only living spec (never registered in production builds).
export function UiPreview() {
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4 p-6">
      <h1 className="font-display text-xl">UI preview (dev only)</h1>
      <Panel title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Panel>
      <Panel title="Inputs & badges">
        <div className="grid gap-3">
          <FormField label="Email">
            <Input placeholder="lord@realm.example" />
          </FormField>
          <FormField label="With error" error="Something is wrong.">
            <Input defaultValue="bad" aria-invalid />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Badge variant="level">Level 5</Badge>
            <Badge variant="role">USER</Badge>
            <Badge variant="phase">P10</Badge>
            <Badge variant="success">OK</Badge>
            <Badge variant="warning">Warn</Badge>
            <Badge variant="error">Error</Badge>
            <Badge variant="info">Info</Badge>
          </div>
        </div>
      </Panel>
      <Panel title="Resources & states">
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <ResourceChip resource="gold" amount={1234} cap={5000} />
            <ResourceChip resource="gems" amount={10} compact />
          </div>
          <LoadingState />
          <EmptyState title="Nothing here yet" hint="Future content will appear." />
          <ErrorState message="Something failed." />
          <WarningNote>Storage almost full.</WarningNote>
        </div>
      </Panel>
    </div>
  );
}
