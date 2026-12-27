import {
  Button,
  Card,
  Heading,
  Input,
  Select,
  Stack,
  Text,
  Textarea,
} from "@instatic/host-ui";
import type { Profile } from "../../src/config";
import { LinesField } from "./Fields";
import {
  optionalText,
  patchAddress,
  patchValues,
  removeProfile,
  type FormProps,
} from "./model";

type DetailProps = {
  profile: Profile;
  update: (patch: Partial<Profile>) => void;
  disabled: boolean;
};

function PersonDetails({
  profile,
  update,
  disabled,
  organisations,
}: DetailProps & { organisations: readonly Profile[] }) {
  return (
    <>
      <Input
        label="Job title (optional)"
        placeholder="Founder"
        value={profile.jobTitle ?? ""}
        onChange={(jobTitle) => update({ jobTitle: optionalText(jobTitle) })}
        disabled={disabled}
      />
      <Select
        label="Works for (optional)"
        value={profile.worksFor ?? ""}
        options={[
          { value: "", label: "Not set" },
          ...organisations.map((item) => ({
            value: item.id,
            label: item.name || "Unnamed profile",
          })),
        ]}
        onChange={(worksFor) => update({ worksFor: worksFor || undefined })}
        disabled={disabled}
      />
    </>
  );
}

function BusinessDetails({ profile, update, disabled }: DetailProps) {
  const address = (patch: NonNullable<Profile["address"]>) =>
    update({ address: patchAddress(profile.address, patch) });
  return (
    <>
      <Heading level={4}>Company details</Heading>
      <Text>
        Used on the page at the business URL above. Only details visitors can
        also read on that page are published; the footer counts.
      </Text>
      <Input
        label="Legal name (optional)"
        placeholder="Example Publishing Limited"
        value={profile.legalName ?? ""}
        onChange={(legalName) => update({ legalName: optionalText(legalName) })}
        disabled={disabled}
      />
      <Input
        label="VAT number (optional)"
        placeholder="IE1234567A"
        value={profile.vatID ?? ""}
        onChange={(vatID) => update({ vatID: optionalText(vatID) })}
        disabled={disabled}
      />
      <Input
        label="Telephone (optional)"
        placeholder="+353 21 123 4567"
        value={profile.telephone ?? ""}
        onChange={(telephone) => update({ telephone: optionalText(telephone) })}
        disabled={disabled}
      />
      <Textarea
        label="Street address (optional)"
        placeholder={"Unit 2\n14 Main Street"}
        rows={2}
        value={profile.address?.street ?? ""}
        onChange={(street) => address({ street: optionalText(street) })}
        disabled={disabled}
      />
      <Input
        label="Town or city (optional)"
        placeholder="Cork"
        value={profile.address?.locality ?? ""}
        onChange={(locality) => address({ locality: optionalText(locality) })}
        disabled={disabled}
      />
      <Input
        label="County or region (optional)"
        placeholder="County Cork"
        value={profile.address?.region ?? ""}
        onChange={(region) => address({ region: optionalText(region) })}
        disabled={disabled}
      />
      <Input
        label="Postcode (optional)"
        placeholder="T12 X70A"
        value={profile.address?.postalCode ?? ""}
        onChange={(postalCode) => address({ postalCode: optionalText(postalCode) })}
        disabled={disabled}
      />
      <Input
        label="Country code (optional)"
        description="Two letters, for example IE, GB or IT."
        placeholder="IE"
        value={profile.address?.country ?? ""}
        onChange={(country) =>
          address({ country: optionalText(country.trim().toUpperCase()) })
        }
        disabled={disabled}
      />
    </>
  );
}

export function Profiles({ value, onChange, disabled }: FormProps) {
  const profiles = value.profiles ?? [];
  return (
    <Stack gap={16}>
      <Heading level={3}>Business & authors</Heading>
      <Text>
        Add real people or organisations. Author names must also appear in the
        published article. Profile IDs are managed for you.
      </Text>
      <Select
        label="Website publisher"
        description="Choose the organisation or person responsible for this website."
        value={value.publisher ?? ""}
        disabled={disabled}
        options={[
          { value: "", label: "No publisher selected" },
          ...profiles.map((profile) => ({
            value: profile.id,
            label: profile.name || "Unnamed profile",
          })),
        ]}
        onChange={(publisher) =>
          onChange(patchValues(value, { publisher: publisher || undefined }))
        }
      />
      <Select
        label="Default article author"
        description="Used for every article that has no authors of its own in Pages. The name still has to appear on the article."
        value={value.defaultAuthor ?? ""}
        disabled={disabled}
        options={[
          { value: "", label: "No default author" },
          ...profiles.map((profile) => ({
            value: profile.id,
            label: profile.name || "Unnamed profile",
          })),
        ]}
        onChange={(defaultAuthor) =>
          onChange(
            patchValues(value, { defaultAuthor: defaultAuthor || undefined }),
          )
        }
      />
      {profiles.map((profile, index) => {
        const update = (patch: Partial<typeof profile>) =>
          onChange({
            ...value,
            profiles: profiles.map((item, i) =>
              i === index ? patchValues(item, patch) : item,
            ),
          });
        return (
          <Card key={profile.id}>
            <Stack gap={12}>
              <Heading level={4}>
                {profile.name || `Profile ${index + 1}`}
              </Heading>
              <Select
                label="Profile type"
                value={profile.type}
                options={[
                  { value: "Person", label: "Person / author" },
                  { value: "Organization", label: "Business / organisation" },
                ]}
                onChange={(type) => update({ type })}
                disabled={disabled}
              />
              <Input
                label="Name"
                placeholder="Jane Smith or Example Publishing"
                value={profile.name}
                onChange={(name) => update({ name })}
                required
                disabled={disabled}
              />
              <Input
                label="Profile or business URL"
                placeholder="https://example.com/about"
                value={profile.url ?? ""}
                onChange={(url) => update({ url: optionalText(url) })}
                disabled={disabled}
              />
              <Input
                label="Portrait or logo URL"
                placeholder="https://example.com/uploads/logo.png"
                value={profile.image ?? ""}
                onChange={(image) => update({ image: optionalText(image) })}
                disabled={disabled}
              />
              <LinesField
                label="Official social profiles"
                description="One full URL per line. Use only profiles belonging to this person or business."
                placeholder={
                  "https://www.linkedin.com/in/jane-smith\nhttps://www.youtube.com/@example"
                }
                value={profile.sameAs}
                onChange={(sameAs) => update({ sameAs })}
                disabled={disabled}
              />
              <Textarea
                label="Short description (optional)"
                placeholder="One or two sentences that say who this is and what they do."
                rows={2}
                value={profile.description ?? ""}
                onChange={(description) =>
                  update({ description: optionalText(description) })
                }
                disabled={disabled}
              />
              {profile.type === "Person" ? (
                <PersonDetails
                  profile={profile}
                  update={update}
                  disabled={disabled}
                  organisations={profiles.filter(
                    (item) => item.type === "Organization",
                  )}
                />
              ) : (
                <BusinessDetails
                  profile={profile}
                  update={update}
                  disabled={disabled}
                />
              )}
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => onChange(removeProfile(value, profile.id))}
              >
                Remove profile
              </Button>
            </Stack>
          </Card>
        );
      })}
      <Button
        variant="secondary"
        disabled={disabled}
        onClick={() =>
          onChange({
            ...value,
            profiles: [
              ...profiles,
              { id: crypto.randomUUID(), type: "Organization", name: "" },
            ],
          })
        }
      >
        Add business or author
      </Button>
    </Stack>
  );
}
