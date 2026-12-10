/**
 * One-click price-comparison deep links (best-effort, no scraping).
 * Domestic LCC/OTA subsidy prices may beat Google Flights — these links let the
 * user verify on Ctrip / Qunar / Spring Airlines / Skyscanner in one tap.
 */
import { createQuery, Passengers } from "fast-flights-ts";
import type { DealLinks, SearchRequest } from "./types.js";
import { cityName, regionOf } from "./cities.js";

function yymmdd(date: string): string {
  return date.slice(2).replace(/-/g, "");
}

export function buildDealLinks(req: SearchRequest): DealLinks {
  const first = req.legs[0]!;
  const last = req.legs[req.legs.length - 1]!;
  const from = first.from.toLowerCase();
  const to = first.to.toLowerCase();
  const isRound = req.tripType !== "one-way" && req.legs.length >= 2;

  const googleQuery = createQuery({
    flights: req.legs.map((l) => ({ date: l.date, from_airport: l.from, to_airport: l.to })),
    trip: req.tripType === "one-way" ? "one-way" : req.tripType === "round-trip" ? "round-trip" : "multi-city",
    seat: "economy",
    passengers: new Passengers({ adults: req.passengers?.adults ?? 1 }),
    currency: (req.currency ?? "CNY") as "CNY",
  });

  const ctrip = isRound
    ? `https://flights.ctrip.com/online/list/round-${from}-${to}?depdate=${first.date}&arrdate=${last.date}`
    : `https://flights.ctrip.com/online/list/oneway-${from}-${to}?depdate=${first.date}`;

  const qunar = isRound
    ? `https://flight.qunar.com/site/inter_list.htm?searchDepartureAirport=${encodeURIComponent(cityName(first.from))}&searchArrivalAirport=${encodeURIComponent(cityName(first.to))}&searchDepartureTime=${first.date}&searchArrivalTime=${last.date}`
    : `https://flight.qunar.com/site/oneway_list.htm?searchDepartureAirport=${encodeURIComponent(cityName(first.from))}&searchArrivalAirport=${encodeURIComponent(cityName(first.to))}&searchDepartureTime=${first.date}`;

  const skyscanner = isRound
    ? `https://www.skyscanner.net/transport/flights/${from}/${to}/${yymmdd(first.date)}/${yymmdd(last.date)}/`
    : `https://www.skyscanner.net/transport/flights/${from}/${to}/${yymmdd(first.date)}/`;

  const links: DealLinks = { google: googleQuery.url(), ctrip, qunar, skyscanner };
  links.fliggy = `https://sjipiao.fliggy.com/flight_search_result.htm?depCity=${encodeURIComponent(cityName(first.from))}&arrCity=${encodeURIComponent(cityName(first.to))}&depDate=${first.date}`;
  if (regionOf(first.to) === "domestic") {
    links.spring = `https://www.ch.com/`;
  }
  return links;
}