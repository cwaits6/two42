"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { isSocialService, socialServiceName, type WebsiteKind } from "@/lib/profile/socialProfiles";
import {
  SAY_NAME_EXAMPLE,
  SAY_NAME_HELP_LEAD,
  servicesFor,
  socialFieldId,
  socialServiceId,
  type MoreDetailsErrors,
  type MoreDetailsState,
} from "@/components/profile/moreDetailsForm";

const KIND_ITEMS: { value: WebsiteKind; label: string }[] = [
  { value: "website", label: "Website" },
  { value: "business", label: "Business" },
];

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" onClick={onClick} aria-label={label} className="text-brand-primary-text">
      Remove
    </Button>
  );
}

/**
 * Details a person adds one at a time below the usual fields. None shows as an
 * empty field until it is added, and removing one clears it on save.
 */
export function MoreDetails({
  state,
  onChange,
  errors,
  onFocus,
}: {
  state: MoreDetailsState;
  onChange: (next: MoreDetailsState) => void;
  errors: MoreDetailsErrors;
  /** Moves focus to a field once the render that shows it lands. */
  onFocus: (id: string) => void;
}) {
  const nextKey = state.social.reduce((max, row) => Math.max(max, row.key), -1) + 1;
  const canAddSocial = servicesFor(state, null).length > 0;

  return (
    <section aria-labelledby="more-details-heading" className="space-y-5">
      <h2 id="more-details-heading" className="text-lg font-semibold">
        More details
      </h2>

      {state.workEmail !== null && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="work_email" className="text-base">
              Work email
            </Label>
            <RemoveButton label="Remove work email" onClick={() => onChange({ ...state, workEmail: null })} />
          </div>
          <Input
            id="work_email"
            type="email"
            inputMode="email"
            autoComplete="work email"
            value={state.workEmail}
            onChange={(e) => onChange({ ...state, workEmail: e.target.value })}
            {...invalidFieldProps("work_email", errors.work_email)}
          />
          <FieldError fieldId="work_email" message={errors.work_email} />
        </div>
      )}

      {state.website && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="website_url" className="text-base">
              Website
            </Label>
            <RemoveButton label="Remove website" onClick={() => onChange({ ...state, website: null })} />
          </div>
          <Input
            id="website_url"
            type="url"
            inputMode="url"
            autoComplete="url"
            value={state.website.url}
            onChange={(e) => onChange({ ...state, website: { ...state.website!, url: e.target.value } })}
            {...invalidFieldProps("website_url", errors.website_url)}
          />
          <FieldError fieldId="website_url" message={errors.website_url} />
          <p className="text-base text-muted-foreground">Use an address that starts with https://.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="website_kind" className="text-base">
              Shown as
            </Label>
            <Select
              items={KIND_ITEMS}
              value={state.website.kind}
              onValueChange={(v) =>
                onChange({ ...state, website: { ...state.website!, kind: v === "business" ? "business" : "website" } })
              }
            >
              <SelectTrigger id="website_kind" className="min-w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KIND_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {state.social.map((row) => {
        const items = servicesFor(state, row.service).map((s) => ({ value: s.service, label: s.name }));
        const name = row.service ? socialServiceName(row.service) : null;
        const setRow = (patch: Partial<(typeof state.social)[number]>) =>
          onChange({ ...state, social: state.social.map((r) => (r.key === row.key ? { ...r, ...patch } : r)) });
        return (
          <div key={row.key} className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p id={`social_label_${row.key}`} className="text-base font-medium">
                Social profile
              </p>
              <RemoveButton
                label={name ? `Remove ${name}` : "Remove social profile"}
                onClick={() => onChange({ ...state, social: state.social.filter((r) => r.key !== row.key) })}
              />
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Select
                items={items}
                value={row.service}
                onValueChange={(v) => setRow({ service: v && isSocialService(v) ? v : null })}
              >
                <SelectTrigger
                  id={socialServiceId(row.key)}
                  aria-label="Service"
                  className="w-full sm:w-44"
                  {...invalidFieldProps(socialServiceId(row.key), errors[socialServiceId(row.key)])}
                >
                  <SelectValue placeholder="Choose a service" />
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                id={socialFieldId(row.key)}
                aria-label={name ? `${name} username or link` : "Username or link"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={row.value}
                onChange={(e) => setRow({ value: e.target.value })}
                {...invalidFieldProps(socialFieldId(row.key), errors[socialFieldId(row.key)])}
              />
            </div>
            <FieldError fieldId={socialServiceId(row.key)} message={errors[socialServiceId(row.key)]} />
            <FieldError fieldId={socialFieldId(row.key)} message={errors[socialFieldId(row.key)]} />
            <p className="text-base text-muted-foreground">Type the username, or paste a link to the profile.</p>
          </div>
        );
      })}

      {state.sayName && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p id="say-name-label" className="text-base font-medium">
              How to say your name
            </p>
            <RemoveButton label="Remove how to say your name" onClick={() => onChange({ ...state, sayName: null })} />
          </div>
          <p className="text-base text-muted-foreground">
            {SAY_NAME_HELP_LEAD} <em>{SAY_NAME_EXAMPLE}</em>.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="phonetic_first_name" className="text-base">
                First name
              </Label>
              <Input
                id="phonetic_first_name"
                value={state.sayName.first}
                onChange={(e) => onChange({ ...state, sayName: { ...state.sayName!, first: e.target.value } })}
                {...invalidFieldProps("phonetic_first_name", errors.phonetic_first_name)}
              />
              <FieldError fieldId="phonetic_first_name" message={errors.phonetic_first_name} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="phonetic_last_name" className="text-base">
                Last name
              </Label>
              <Input
                id="phonetic_last_name"
                value={state.sayName.last}
                onChange={(e) => onChange({ ...state, sayName: { ...state.sayName!, last: e.target.value } })}
                {...invalidFieldProps("phonetic_last_name", errors.phonetic_last_name)}
              />
              <FieldError fieldId="phonetic_last_name" message={errors.phonetic_last_name} />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        {state.workEmail === null && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onChange({ ...state, workEmail: "" });
              onFocus("work_email");
            }}
          >
            <Plus aria-hidden="true" />
            Add a work email
          </Button>
        )}
        {!state.website && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onChange({ ...state, website: { url: "", kind: "website" } });
              onFocus("website_url");
            }}
          >
            <Plus aria-hidden="true" />
            Add a website
          </Button>
        )}
        {canAddSocial && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onChange({ ...state, social: [...state.social, { key: nextKey, service: null, value: "" }] });
              onFocus(socialServiceId(nextKey));
            }}
          >
            <Plus aria-hidden="true" />
            Add a social profile
          </Button>
        )}
        {!state.sayName && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onChange({ ...state, sayName: { first: "", last: "" } });
              onFocus("phonetic_first_name");
            }}
          >
            <Plus aria-hidden="true" />
            Add how to say your name
          </Button>
        )}
      </div>
    </section>
  );
}
