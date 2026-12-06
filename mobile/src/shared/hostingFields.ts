// Copied from components/supperClub/HostingFields.tsx in the web app; keep the two in step.
// Holds only the members the app uses.

export interface AddressFields {
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
}

export const NO_ADDRESS: AddressFields = { address_line1: "", address_line2: "", city: "", state: "", postal_code: "" };

export interface HostingErrors {
  seats?: string;
  line1?: string;
}

// Mirrors supper_parties_seats_check.
const MIN_SEATS = 2;
const MAX_SEATS = 20;

/** What a host must give before publish can seat them: seats and a street address. */
export function hostingErrors(seats: string, address: AddressFields): HostingErrors {
  const count = Number(seats);
  return {
    seats: Number.isInteger(count) && count >= MIN_SEATS && count <= MAX_SEATS ? undefined : "Enter 2 to 20 seats.",
    line1: address.address_line1.trim() ? undefined : "Enter the address for the suppers.",
  };
}

/** The supper_party_addresses row for an upsert on party_id. */
export function addressRow(keys: { party_id: string; rotation_id: string; group_id: string }, address: AddressFields) {
  return {
    ...keys,
    address_line1: address.address_line1.trim(),
    address_line2: address.address_line2.trim() || null,
    city: address.city.trim() || null,
    state: address.state.trim() || null,
    postal_code: address.postal_code.trim() || null,
  };
}
