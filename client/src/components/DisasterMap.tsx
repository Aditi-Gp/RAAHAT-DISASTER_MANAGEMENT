import api from "@/services/apiClient";
import axios from "axios";
import { latLng, type LatLngTuple } from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useState } from "react";
import {
  CircleMarker, LayersControl, MapContainer, Polygon, Polyline, Popup, TileLayer, useMap,
} from "react-leaflet";
import { Button } from "./ui/button";

type Point = { latitude: number; longitude: number };
type DisasterMarker = Point & {
  id: string;
  type: string;
  severity: string;
  name: string;
  sosCount?: number;
  affectedArea?: LatLngTuple[];
};
type SOSAlert = Point & { id: string | number };
type Shelter = Point & { id: string; name: string; capacity: number };
type RouteEndpoints = { origin: Point; destination: Point };
type RoadRoute = { distanceMeters: number; durationSeconds: number; coordinates: [number, number][] };

interface DisasterMapProps {
  disasters?: DisasterMarker[];
  sosAlerts?: SOSAlert[];
  safeShelters?: Shelter[];
  isAdmin?: boolean;
  canSearchNearby?: boolean;
  sampleSOS?: boolean;
  routeEndpoints?: RouteEndpoints;
}

const center: LatLngTuple = [20.5937, 78.9629];
const osmAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const cartoKey = import.meta.env.VITE_CARTO_BASEMAP_KEY;
const cartoUrl = cartoKey
  ? `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey)}`
  : "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
const exampleZones: { label: string; points: LatLngTuple[] }[] = [
  { label: "Sample flood area", points: [[25.0961, 85.3131], [25.5941, 85.1376], [25.644, 85.9063], [25.2048, 86.083]] },
  { label: "Sample earthquake area", points: [[31.1048, 77.1734], [32.0836, 77.5719], [31.8853, 78.0747], [31.2256, 77.7089]] },
];

const position = ({ latitude, longitude }: Point): LatLngTuple => [latitude, longitude];
const isPoint = ({ latitude, longitude }: Point) =>
  Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
  Number.isFinite(longitude) && Math.abs(longitude) <= 180;

function FitRoute({ points }: { points: LatLngTuple[] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 1) map.fitBounds(points, { padding: [24, 24], maxZoom: 15 });
  }, [map, points]);
  return null;
}

function errorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || fallback;
  }
  return fallback;
}

export default function DisasterMap({
  disasters = [], sosAlerts = [], safeShelters = [], isAdmin = false,
  canSearchNearby = false, sampleSOS = false, routeEndpoints,
}: DisasterMapProps) {
  const [location, setLocation] = useState<Point>();
  const [submittedSOS, setSubmittedSOS] = useState<SOSAlert>();
  const [selectedSOS, setSelectedSOS] = useState<SOSAlert>();
  const [selectedShelter, setSelectedShelter] = useState<Shelter>();
  const [nearby, setNearby] = useState<{ alerts: SOSAlert[]; total: number }>();
  const [nearbyMessage, setNearbyMessage] = useState("");
  const [locationMessage, setLocationMessage] = useState("");
  const [sosMessage, setSosMessage] = useState("");
  const [routeMessage, setRouteMessage] = useState("");
  const [route, setRoute] = useState<{ points: LatLngTuple[]; summary: string }>();
  const [busy, setBusy] = useState<"route" | "sos" | "nearby">();
  const [tileFailed, setTileFailed] = useState(false);

  const originLat = routeEndpoints?.origin.latitude;
  const originLng = routeEndpoints?.origin.longitude;
  const destLat = routeEndpoints?.destination.latitude;
  const destLng = routeEndpoints?.destination.longitude;

  useEffect(() => {
    setRoute(undefined);
    setRouteMessage("");
  }, [originLat, originLng, destLat, destLng]);

  const visibleSOS = nearby?.alerts ?? sosAlerts;
  const markers = submittedSOS && !visibleSOS.some(alert => String(alert.id) === String(submittedSOS.id))
    ? [...visibleSOS, submittedSOS]
    : visibleSOS;

  function locate() {
    if (!navigator.geolocation) {
      setLocationMessage("Location is unavailable in this browser.");
      return;
    }
    setLocationMessage("Getting your location…");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLocation({ latitude: coords.latitude, longitude: coords.longitude });
      setLocationMessage("Location ready.");
    }, () => setLocationMessage("Could not get your location. Check your browser permissions."), { timeout: 10000 });
  }

  async function submitSOS() {
    if (!location || busy) return;
    setBusy("sos");
    setSosMessage("Saving your prototype SOS…");
    try {
      await api.put("/user/location", location);
      const { data } = await api.post<{ data: { sos: { id: number; location: Point } } }>("/sos", {
        text: "Assistance requested through the Raahat prototype",
      });
      setSubmittedSOS({ id: data.data.sos.id, ...data.data.sos.location });
      setSosMessage("SOS saved in the prototype.");
    } catch (error) {
      setSosMessage(errorMessage(error, "The API could not confirm that the SOS was saved."));
    } finally {
      setBusy(undefined);
    }
  }

  async function findNearby() {
    if (!location || busy) return;
    setBusy("nearby");
    setNearby(undefined);
    setSelectedSOS(undefined);
    setNearbyMessage("Searching for SOS requests within 10 km…");
    try {
      const { data } = await api.get<{ data: { sosRequests: SOSAlert[]; pagination: { total: number } } }>("/sos", {
        params: { ...location, radius: 10000, sort: "distance", limit: 100 },
      });
      setNearby({ alerts: data.data.sosRequests, total: data.data.pagination.total });
      setNearbyMessage(data.data.pagination.total === 0 ? "No SOS requests within 10 km." : "");
    } catch (error) {
      setNearby({ alerts: [], total: 0 });
      setNearbyMessage(errorMessage(error, "Nearby SOS search is unavailable."));
    } finally {
      setBusy(undefined);
    }
  }

  async function findRoute() {
    const origin = routeEndpoints?.origin ?? (isAdmin && selectedSOS ? selectedSOS : location);
    const nearest = origin && safeShelters.filter(isPoint).reduce<Shelter | undefined>((best, shelter) =>
      !best || latLng(position(origin)).distanceTo(position(shelter)) < latLng(position(origin)).distanceTo(position(best))
        ? shelter : best, undefined);
    const shelter = selectedShelter ?? nearest;
    const destination = routeEndpoints?.destination ?? shelter;
    if (!origin || !destination || !isPoint(origin) || !isPoint(destination) || busy) return;
    setBusy("route");
    setRoute(undefined);
    setRouteMessage("Calculating road route…");
    try {
      const { data } = await api.post<{ data: RoadRoute }>("/routing/route", {
        origin: { latitude: origin.latitude, longitude: origin.longitude },
        destination: { latitude: destination.latitude, longitude: destination.longitude },
      });
      const { coordinates, distanceMeters, durationSeconds } = data.data;
      setRoute({
        points: coordinates.map(([longitude, latitude]) => [latitude, longitude]),
        summary: `${shelter && !routeEndpoints ? `${shelter.name} (sample shelter) · ` : ""}${(distanceMeters / 1000).toFixed(1)} km · ${Math.round(durationSeconds / 60)} min estimated`,
      });
      setRouteMessage("");
    } catch (error) {
      setRouteMessage(errorMessage(error, "Road routing is unavailable."));
    } finally {
      setBusy(undefined);
    }
  }

  const tileEvents = { tileload: () => setTileFailed(false), tileerror: () => setTileFailed(true) };
  const canRoute = routeEndpoints ?? ((location || (isAdmin && selectedSOS)) && safeShelters.some(isPoint));
  return (
    <section aria-label="Incident map" className="min-w-0 space-y-3">
      <p className="text-sm text-muted-foreground">
        Prototype map. SOS submissions are recorded in Raahat and do not dispatch emergency services.
      </p>
      <div className="flex flex-wrap gap-2">
        {!routeEndpoints && <>
          <Button type="button" variant="outline" onClick={locate} disabled={!!busy}>Use my location</Button>
          <Button type="button" variant="destructive" onClick={submitSOS} disabled={!location || !!busy}>Submit prototype SOS</Button>
          {canSearchNearby && <Button type="button" variant="outline" onClick={findNearby} disabled={!location || !!busy}>Find SOS within 10 km</Button>}
          {nearby && <Button type="button" variant="ghost" disabled={!!busy} onClick={() => { setNearby(undefined); setNearbyMessage(""); }}>Clear nearby search</Button>}
        </>}
        {(routeEndpoints || safeShelters.length > 0) && <Button type="button" variant="outline" onClick={findRoute}
          disabled={!canRoute || !!busy}>Show road route</Button>}
      </div>
      {isAdmin && safeShelters.length > 0 && <p className="text-sm">Select an SOS marker and a sample shelter to plan a route. Without a shelter selection, Raahat uses the closest sample by straight-line distance.</p>}
      <div role="status" className="space-y-1 text-sm">
        {locationMessage && <p>{locationMessage}</p>}
        {sosMessage && <p>{sosMessage}</p>}
        {nearbyMessage && <p>{nearbyMessage}</p>}
        {nearby && nearby.total > 0 && <p>Showing {nearby.alerts.length} of {nearby.total} nearby SOS requests.</p>}
        {!nearby && sampleSOS && <p>Sample SOS markers are displayed.</p>}
        {routeMessage && <p>{routeMessage}</p>}
        {route && <p>{route.summary}. Road estimate. Live hazards and closures are unverified.</p>}
        {tileFailed && <p>Some background tiles are unavailable. Incident markers may still be visible.</p>}
      </div>
      <MapContainer center={routeEndpoints && isPoint(routeEndpoints.destination) ? position(routeEndpoints.destination) : center}
        zoom={routeEndpoints ? 10 : 5} scrollWheelZoom={false} className="isolate h-[440px] w-full rounded-lg border bg-slate-100">
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked name="OpenStreetMap">
            <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution={osmAttribution} maxZoom={19} eventHandlers={tileEvents} />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="CARTO Voyager">
            <TileLayer url={cartoUrl}
              attribution={`${osmAttribution} &copy; <a href="https://carto.com/attributions">CARTO</a>`}
              maxZoom={19} eventHandlers={tileEvents} />
          </LayersControl.BaseLayer>
        </LayersControl>
        {location && <CircleMarker center={position(location)} radius={7} pathOptions={{ color: "#2563eb" }}><Popup>Your location</Popup></CircleMarker>}
        {disasters.filter(isPoint).map(disaster => <CircleMarker key={disaster.id} center={position(disaster)} radius={9}
          pathOptions={{ color: disaster.severity === "critical" ? "#9f1239" : "#d97706", fillOpacity: 0.8 }}>
          <Popup><strong>{disaster.name}</strong><br />{disaster.type}, {disaster.severity}</Popup>
        </CircleMarker>)}
        {markers.filter(isPoint).map(alert => <CircleMarker key={alert.id} center={position(alert)} radius={7}
          pathOptions={{ color: "#dc2626", fillOpacity: 0.9 }} eventHandlers={{ click: () => { if (!busy) setSelectedSOS(alert); } }}>
          <Popup>{!nearby && sampleSOS && alert !== submittedSOS ? "Sample SOS" : "Prototype SOS"} {alert.id}</Popup>
        </CircleMarker>)}
        {safeShelters.filter(isPoint).map(shelter => <CircleMarker key={shelter.id} center={position(shelter)} radius={7}
          pathOptions={{ color: "#15803d", fillOpacity: 0.8 }} eventHandlers={{ click: () => { if (!busy) setSelectedShelter(shelter); } }}>
          <Popup><strong>{shelter.name}</strong><br />Sample shelter · illustrative capacity: {shelter.capacity}</Popup>
        </CircleMarker>)}
        {disasters.filter(d => d.affectedArea && d.affectedArea.length >= 3).map(disaster => (
          <Polygon key={`${disaster.id}-area`} positions={disaster.affectedArea!}
            pathOptions={{ color: disaster.severity === "critical" ? "#9f1239" : "#7c3aed", dashArray: "5 6", fillOpacity: 0.14 }}>
            <Popup><strong>{disaster.name}</strong><br />{disaster.type} affected zone</Popup>
          </Polygon>
        ))}
        {!routeEndpoints && !disasters.some(d => d.affectedArea && d.affectedArea.length >= 3) && exampleZones.map(zone => <Polygon key={zone.label} positions={zone.points}
          pathOptions={{ color: "#7c3aed", dashArray: "5 6", fillOpacity: 0.12 }}><Popup>{zone.label}</Popup></Polygon>)}
        {route && <><Polyline positions={route.points} pathOptions={{ color: "#1d4ed8", weight: 5 }} /><FitRoute points={route.points} /></>}
      </MapContainer>
      {selectedShelter && <p className="text-sm">Selected sample shelter: {selectedShelter.name}</p>}
      {isAdmin && selectedSOS && <p className="text-sm">Selected SOS: {selectedSOS.id}</p>}
    </section>
  );
}
