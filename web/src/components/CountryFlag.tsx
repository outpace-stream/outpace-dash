import { createContext, type ReactNode, useContext } from "react";

import { type CountryLookup, useCountries } from "@/lib/geoip";

/** One SVG per country, emitted as separate assets and fetched only when shown. */
const FLAGS = import.meta.glob<string>("../../node_modules/flag-icons/flags/4x3/*.svg", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

function flagUrl(code: string): string | undefined {
  return FLAGS[`../../node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`];
}

let regionNames: Intl.DisplayNames | null | undefined;

/** The English country name for a code, falling back to the code. */
export function countryName(code: string): string {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
      regionNames = null;
    }
  }
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

const NO_COUNTRIES: CountryLookup = { countryOf: () => null, any: false };
const CountryContext = createContext<CountryLookup>(NO_COUNTRIES);

/** Looks up the countries of `addresses` for the flags rendered inside. */
export function CountryProvider({
  addresses,
  children,
}: {
  addresses: readonly (string | null)[];
  children: ReactNode;
}) {
  const lookup = useCountries(addresses);
  return <CountryContext.Provider value={lookup}>{children}</CountryContext.Provider>;
}

/** The flag of a peer address's country, or nothing when unknown, private or hidden. */
export function CountryFlag({ address }: { address: string | null }) {
  const code = useContext(CountryContext).countryOf(address);
  const src = code ? flagUrl(code) : undefined;
  if (!code || !src) return null;
  const name = countryName(code);
  return (
    <img
      src={src}
      alt={name}
      title={name}
      width={16}
      height={12}
      loading="lazy"
      className="inline-block h-3 w-4 shrink-0 rounded-[2px] object-cover"
      data-country={code}
    />
  );
}

/** The CC BY 4.0 credit DB-IP asks for, shown wherever a flag is. */
export function GeoAttribution() {
  if (!useContext(CountryContext).any) return null;
  return (
    <a
      href="https://db-ip.com"
      target="_blank"
      rel="noreferrer"
      className="underline-offset-4 hover:underline"
    >
      IP Geolocation by DB-IP
    </a>
  );
}
