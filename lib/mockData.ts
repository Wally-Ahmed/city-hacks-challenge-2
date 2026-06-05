// Deterministic, realistic sample data for offline demos and as a live-failure
// fallback. Modeled on a NYC public-school building portfolio: real buildings
// with real coordinates, plausible facility assets, and a spread of statuses,
// priorities, and due dates (some intentionally overdue) so every counter and
// filter has something to show.
//
// Dates are computed relative to `now` at call time, so "overdue" stays
// truthful no matter when the demo runs.

import type { WorkOrder } from "@/lib/types";

interface Building {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

const BUILDINGS: Building[] = [
  { id: "BLD-STUY", name: "Stuyvesant High School", address: "345 Chambers St, New York, NY 10282", lat: 40.7178, lng: -74.0139 },
  { id: "BLD-BTHS", name: "Brooklyn Technical High School", address: "29 Fort Greene Pl, Brooklyn, NY 11217", lat: 40.6890, lng: -73.9766 },
  { id: "BLD-BXSCI", name: "Bronx High School of Science", address: "75 W 205th St, Bronx, NY 10468", lat: 40.8784, lng: -73.8907 },
  { id: "BLD-FHHS", name: "Forest Hills High School", address: "67-01 110th St, Forest Hills, NY 11375", lat: 40.7270, lng: -73.8410 },
  { id: "BLD-CURT", name: "Curtis High School", address: "105 Hamilton Ave, Staten Island, NY 10301", lat: 40.6432, lng: -74.0875 },
  { id: "BLD-THHS", name: "Townsend Harris High School", address: "149-11 Melbourne Ave, Flushing, NY 11367", lat: 40.7340, lng: -73.8060 },
  { id: "BLD-MIDW", name: "Midwood High School", address: "2839 Bedford Ave, Brooklyn, NY 11210", lat: 40.6213, lng: -73.9569 },
  { id: "BLD-FTHM", name: "Fort Hamilton High School", address: "8301 Shore Rd, Brooklyn, NY 11209", lat: 40.6155, lng: -74.0357 },
  { id: "BLD-DWC", name: "DeWitt Clinton High School", address: "100 W Mosholu Pkwy S, Bronx, NY 10468", lat: 40.8800, lng: -73.8890 },
];

const ASSIGNEES: (readonly [string, string] | null)[] = [
  ["TECH-01", "Marcus Reyes"],
  ["TECH-02", "Priya Anand"],
  ["TECH-03", "Devon Clarke"],
  ["TECH-04", "Aisha Bello"],
  ["TECH-05", "Tom Nguyen"],
  ["TECH-06", "Sofia Russo"],
  null, // Unassigned
];

// [buildingIdx, category, assetName, title, status, priority, createdDaysAgo, dueOffsetDays, assigneeIdx]
type Spec = [number, string, string, string, string, string, number, number, number];

const SPECS: Spec[] = [
  [0, "HVAC", "RTU-3 Rooftop Unit", "No heat in 3rd-floor east classrooms", "In Progress", "Critical", 6, -2, 0],
  [0, "Fire & Life Safety", "Fire Alarm Panel FACP-1", "FACP showing trouble on Zone 4", "Open", "Critical", 1, 1, 4],
  [0, "Vertical Transport", "Passenger Elevator P-1", "Elevator P-1 stalling between floors 2 and 3", "On Hold", "High", 12, 4, 2],
  [1, "Electrical", "Main Switchgear MSB-1", "Intermittent power loss in machine shop", "Open", "Critical", 3, -1, 1],
  [1, "Plumbing", "Domestic Water Booster Pump", "Low water pressure on upper floors", "In Progress", "High", 8, 3, 3],
  [1, "HVAC", "Chiller Plant A", "Chiller A short-cycling, high head pressure", "Open", "High", 2, 6, 0],
  [1, "Envelope & Roofing", "Roof Section C Membrane", "Water intrusion above auditorium", "Open", "Medium", 20, -5, 6],
  [2, "HVAC", "Boiler #2", "Boiler #2 low-water cutoff tripping", "In Progress", "Critical", 5, 0, 4],
  [2, "Electrical", "Emergency Generator", "Weekly generator test failed to start", "Open", "High", 4, 2, 1],
  [2, "Security", "Access Control Door 12", "Main entrance card reader offline", "Completed", "Medium", 14, -7, 2],
  [3, "Plumbing", "Hot Water Heater HW-1", "No hot water in locker rooms", "Open", "High", 2, 1, 5],
  [3, "HVAC", "AHU East Wing", "AHU belt squealing, reduced airflow", "On Hold", "Medium", 9, 8, 3],
  [3, "Fire & Life Safety", "Sprinkler Riser 2", "Annual sprinkler inspection due", "Open", "Medium", 1, 9, 6],
  [4, "Vertical Transport", "Freight Elevator F-2", "Freight elevator door not closing fully", "In Progress", "High", 7, -3, 0],
  [4, "Electrical", "Panel LP-4 Gymnasium", "Half the gym lights out", "Open", "Medium", 3, 2, 4],
  [5, "HVAC", "RTU-7 Rooftop Unit", "Cafeteria too warm, RTU-7 not cooling", "Open", "Medium", 4, 5, 5],
  [5, "Plumbing", "Sump Pump Basement", "Basement sump pump running continuously", "Open", "High", 2, -1, 1],
  [5, "Envelope & Roofing", "Auditorium Skylight", "Skylight seal failing, minor drip", "Completed", "Low", 30, -12, 2],
  [6, "Fire & Life Safety", "Standpipe Zone 3", "Standpipe pressure test overdue", "Open", "High", 18, -6, 6],
  [6, "HVAC", "Boiler #1", "Boiler #1 making knocking noise", "On Hold", "Medium", 11, 7, 3],
  [6, "Security", "CCTV NVR Rack", "NVR not recording cameras 8-14", "In Progress", "Medium", 6, 1, 0],
  [7, "Electrical", "Switchgear MSB-2", "Breaker tripping in science wing", "Open", "Critical", 1, 0, 4],
  [7, "Plumbing", "Domestic Water Booster Pump", "Booster pump cycling, possible leak", "Open", "Medium", 5, 4, 5],
  [8, "HVAC", "Chiller Plant B", "Chiller B condenser fan fault", "Open", "High", 3, -2, 1],
  [8, "Vertical Transport", "Passenger Elevator P-2", "Routine elevator maintenance", "Completed", "Low", 22, -9, 2],
];

function pad(n: number): string {
  return String(n).padStart(4, "0");
}

/** Build the deterministic sample portfolio relative to `now`. */
export function buildMockWorkOrders(now: Date = new Date()): WorkOrder[] {
  const day = 86_400_000;
  return SPECS.map((spec, i) => {
    const [bIdx, category, assetName, title, status, priority, createdDaysAgo, dueOffset, asgIdx] = spec;
    const b = BUILDINGS[bIdx];
    const assignee = ASSIGNEES[asgIdx];
    const createdAt = new Date(now.getTime() - createdDaysAgo * day).toISOString();
    const dueDate = new Date(now.getTime() + dueOffset * day).toISOString();
    const assetSlug = `${b.id}-${category.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase()}-${i}`;
    return {
      id: `WO-${pad(1000 + i)}`,
      title,
      status,
      priority,
      createdAt,
      dueDate,
      asset: { id: assetSlug, name: assetName, category },
      location: {
        id: b.id,
        locationName: b.name,
        address: b.address,
        lat: b.lat,
        lng: b.lng,
      },
      assignee: assignee ? { id: assignee[0], name: assignee[1] } : null,
    } satisfies WorkOrder;
  });
}
