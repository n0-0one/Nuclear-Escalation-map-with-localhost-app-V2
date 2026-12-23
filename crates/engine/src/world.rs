//! Fixed units of the identified battle and what we know about each one.
//!
//! How a unit's state is decided, strongest evidence first:
//!
//! 1. A manual mark by the user.
//! 2. The unit is on the game's map right now -> alive.
//! 3. The kill feed names the unit type and one unit of that type just left
//!    the map (or only one exists) -> destroyed, confirmed.
//! 4. The unit left the map while its neighbours in the same site stayed
//!    visible -> destroyed, likely. Enemy units are only drawn while a
//!    friendly unit detects them, so vanishing alone proves nothing; the
//!    neighbours staying visible is what makes it meaningful.
//!
//! 5. A unit that should be on the map is not -> destroyed, likely. This is
//!    what makes joining a running battle work, where nobody saw it die:
//!    the game always sends friendly ground units, so a missing one is gone;
//!    an enemy unit is missing when its closest neighbours on several sides
//!    are on the map and it still does not show up. How long that takes is
//!    learned from the battle itself (`Absence`).
//!
//! Depot buildings are units too: the kill feed names them and they are what
//! a depot's repair and its guards' return depend on.
//!
//! A unit seen again is alive again, whatever was decided before. Once the
//! time the mission takes to bring a unit back has passed, it is unknown.

use crate::geo::{Grid, V2};
use crate::pack::{Level, Pack};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};

/// A map icon within this distance of a mission placement is that unit. The
/// game's icons can sit tens of metres off the mission position, and each
/// icon and each unit is used once per frame, nearest pairs first.
/// Kill-feed lines this close together, and units this close to each other,
/// can belong to one explosion.
const BLAST_S: f64 = 2.5;
const BLAST_M: f64 = 1200.0;
/// How far around a site other enemy units show that the team can see there.
const WIDE_M: f64 = 9000.0;
/// Depot buildings share the unit list; their slots start here.
pub const BUILDING_SLOT: u16 = 1000;
const MATCH_M: f64 = 60.0;
const MATCH_APPROX_M: f64 = 100.0;
/// An icon of the other team at a site counts as an occupier this much
/// worse than one of the site's own team at the same distance.
/// How close an icon must be to bring a destroyed unit back.
const REVIVE_M: f64 = 20.0;
const FOREIGN_PENALTY_M: f64 = 25.0;
/// Occupiers must hold a site this long, with none of the owner's units in
/// sight there, before the site counts as captured.
const CAPTURE_HOLD_S: f64 = 4.0;
/// Units this close count as neighbours that share detection.
const WITNESS_M: f64 = 450.0;
/// A kill-feed line and a disappearance this close in time belong together.
const PAIR_S: f64 = 12.0;
/// Neighbours must stay visible this long after a unit vanishes before the
/// vanishing counts as a kill. When a detecting aircraft flies away, a whole
/// site drops off the map within a second or two of each other.
const WITNESS_HOLD_S: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Unknown,
    Alive,
    Destroyed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Proof {
    None,
    Likely,
    Confirmed,
    Manual,
}

#[derive(Debug, Clone)]
pub struct Unit {
    pub site: u16,
    pub slot: u16,
    pub team: u8,
    pub pos: V2,
    pub id: String,
    pub approx: bool,
    pub restore_s: Option<f64>,
    pub status: Status,
    pub proof: Proof,
    pub seen_at: f64,
    /// Start of the current unbroken stretch of being visible.
    pub streak_from: f64,
    pub lost_at: Option<f64>,
    /// When it was destroyed, if that is known.
    pub destroyed_at: Option<f64>,
    /// Latest moment it can have been destroyed.
    gone_by: f64,
    /// Decided only from its absence; a sighting then counts as a false call.
    by_absence: bool,
    /// A depot building (fuel tanks, ammo store, tank garage).
    pub building: bool,
    /// Index into `World::motions` for units that move (ships).
    pub mobile: Option<u16>,
}

/// How a ship moves: along its closed patrol route at a steady speed.
#[derive(Debug, Clone)]
pub struct Motion {
    pub path: crate::geo::Path,
    /// Metres per second.
    pub speed: f64,
    /// Position along the route at `t_ref`.
    pub s_ref: f64,
    pub t_ref: f64,
    /// The position comes from a sighting (rather than the battle clock or a guess).
    pub anchored: bool,
    /// Placed from the battle clock (true) or only guessed (false).
    pub timed: bool,
    last_obs: Option<(f64, f64)>,
}

impl Motion {
    pub fn s_at(&self, now: f64) -> f64 {
        let length = self.path.length().max(1.0);
        (self.s_ref + self.speed * (now - self.t_ref)).rem_euclid(length)
    }
    pub fn at(&self, now: f64) -> (V2, V2) {
        self.path.at(self.s_at(now))
    }
}

impl Unit {
    pub fn visible(&self, now: f64) -> bool {
        now - self.seen_at < 1.6
    }
    pub fn counts_as_alive(&self) -> bool {
        self.status != Status::Destroyed
    }
}

#[derive(Debug, Clone)]
struct PendingKill {
    ids: Vec<String>,
    at: f64,
    /// Side of the victim, when the line tells.
    team: Option<u8>,
}

/// One stretch of time during which a unit's neighbours were on the map.
#[derive(Debug, Clone, Copy)]
struct Look {
    from: f64,
    last: f64,
    /// The unit itself showed up during it.
    seen: bool,
    /// How far this stretch went towards "missing long enough" (1 = there).
    credit: f64,
}

/// Learns how long the game takes to show a unit whose neighbours it already
/// shows, and how often "it is missing, so it is gone" was wrong.
#[derive(Debug, Clone, Default)]
pub struct Absence {
    delays: VecDeque<f64>,
    pub calls: u32,
    pub wrong: u32,
}

impl Absence {
    fn learn(&mut self, delay: f64) {
        self.delays.push_back(delay);
        if self.delays.len() > 300 {
            self.delays.pop_front();
        }
    }
    /// Seconds a unit must be missing before it counts as gone.
    pub fn wait(&self) -> f64 {
        let base = if self.delays.len() < 12 {
            22.0
        } else {
            let mut sorted: Vec<f64> = self.delays.iter().copied().collect();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
            // Never too eager: an aircraft flying along the edge of what it can
            // see may show one half of a site well before the other.
            (sorted[sorted.len() * 95 / 100] * 1.5 + 6.0).clamp(15.0, 60.0)
        };
        base * (1.0 + 4.0 * self.wrong as f64 / self.calls.max(8) as f64)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum KillOutcome {
    /// Matched to one fixed unit: (site index, unit name).
    Located(u16, String),
    /// A fixed unit of that type died but we cannot tell which one yet.
    Unlocated(String),
    /// Not one of the fixed units (a convoy vehicle, for example).
    NotFixed,
}

pub struct World {
    pub level: usize,
    pub variant: usize,
    pub era: usize,
    pub my_team: u8,
    pub units: Vec<Unit>,
    pub site_units: Vec<Vec<u32>>,
    pub motions: Vec<Motion>,
    /// Current owner of each site, and who owned it at the start.
    pub owner: Vec<u8>,
    pub original: Vec<u8>,
    pub owner_proof: Vec<Proof>,
    capturable: Vec<bool>,
    occupied_since: Vec<Option<(u8, f64)>>,
    /// Same-team units close enough to share detection, per unit.
    neighbours: Vec<Vec<u32>>,
    grid: Grid,
    /// Grid entry -> unit index (moving units are not in the grid).
    grid_unit: Vec<u32>,
    /// How far the game's icons sit from the mission positions, learned from
    /// matched pairs (the same shift for the whole map).
    pub offset: V2,
    pending: VecDeque<PendingKill>,
    recent_vanish: VecDeque<(u32, f64)>,
    detect_loss_s: f64,
    looks: Vec<Option<Look>>,
    /// The same, added up over earlier stretches since the unit was last seen.
    evidence: Vec<f64>,
    pub absence: Absence,
    /// Since when enough friendly units are on the map to trust that all are sent.
    friendly_since: Option<f64>,
    /// Since when buildings of [the player's side, the enemy] are clearly being drawn.
    buildings_since: [Option<f64>; 2],
    /// Buildings of each site: indexes into `units`, the depot itself first.
    pub site_buildings: Vec<Vec<u32>>,
    repair_s: f64,
    /// Who holds a site according to the game's own marker there: (team, since).
    marked: Vec<Option<(u8, f64)>>,
    /// Site last taken by vehicles standing on it.
    taken_at: Vec<f64>,
}

impl World {
    pub fn build(pack: &Pack, level: usize, variant: usize, era: usize, my_team: u8) -> World {
        let lvl: &Level = &pack.levels[level];
        let var = &lvl.variants[variant];
        let restore = &pack.core.template_restore;
        let mut units = Vec::new();
        let mut site_units = vec![Vec::new(); var.sites.len()];
        let mut site_buildings = vec![Vec::new(); var.sites.len()];
        let mut grid = Grid::new(120.0);
        let mut grid_unit = Vec::new();
        let mut motions = Vec::new();
        for (si, site) in var.sites.iter().enumerate() {
            // Ships move along their routes; rocket artillery and missile
            // launchers wander inside their areas and are not tracked.
            let route = site
                .route
                .as_ref()
                .filter(|r| site.cat == "ship" && r.pts.len() >= 4);
            if site.moves.is_some() && route.is_none() {
                continue;
            }
            for (ui, placement) in site.units.iter().enumerate() {
                if placement.e >> era & 1 == 0 {
                    continue;
                }
                let restore_s = match placement.l.as_deref() {
                    Some("restore") if restore.restore_seconds > 0.0 => {
                        Some(restore.restore_seconds)
                    }
                    // a depot's guards come back when its building is repaired: see `due`
                    _ => None,
                };
                let mobile = route.map(|route| {
                    let mut points: Vec<V2> =
                        route.pts.chunks_exact(2).map(|c| V2(c[0], c[1])).collect();
                    if route.closed {
                        points.push(points[0]);
                    }
                    // Ships are capped by their own top speed; the routes ask for more.
                    let kph = pack
                        .core
                        .units
                        .get(&placement.u)
                        .and_then(|u| u.kph)
                        .unwrap_or(40.0)
                        .min(if route.speed_kph > 0.0 {
                            route.speed_kph
                        } else {
                            1e9
                        });
                    motions.push(Motion {
                        path: crate::geo::Path::new(points),
                        speed: kph / 3.6,
                        s_ref: 0.0,
                        t_ref: 0.0,
                        anchored: false,
                        timed: false,
                        last_obs: None,
                    });
                    (motions.len() - 1) as u16
                });
                site_units[si].push(units.len() as u32);
                if mobile.is_none() {
                    grid.insert(placement.p);
                    grid_unit.push(units.len() as u32);
                }
                units.push(Unit {
                    site: si as u16,
                    slot: ui as u16,
                    team: site.team,
                    pos: placement.p,
                    id: placement.u.clone(),
                    approx: placement.x != 0,
                    restore_s,
                    status: Status::Unknown,
                    proof: Proof::None,
                    seen_at: f64::NEG_INFINITY,
                    streak_from: f64::NEG_INFINITY,
                    lost_at: None,
                    destroyed_at: None,
                    gone_by: f64::NEG_INFINITY,
                    by_absence: false,
                    building: false,
                    mobile,
                });
            }
            for (bi, placement) in site.bld.iter().enumerate() {
                if placement.e >> era & 1 == 0 {
                    continue;
                }
                site_buildings[si].push(units.len() as u32);
                grid.insert(placement.p);
                grid_unit.push(units.len() as u32);
                units.push(Unit {
                    site: si as u16,
                    slot: BUILDING_SLOT + bi as u16,
                    team: site.team,
                    pos: placement.p,
                    id: placement.u.clone(),
                    approx: false,
                    restore_s: Some(restore.depot_repair_seconds).filter(|s| *s > 0.0),
                    status: Status::Unknown,
                    proof: Proof::None,
                    seen_at: f64::NEG_INFINITY,
                    streak_from: f64::NEG_INFINITY,
                    lost_at: None,
                    destroyed_at: None,
                    gone_by: f64::NEG_INFINITY,
                    by_absence: false,
                    building: true,
                    mobile: None,
                });
            }
        }
        let mut neighbours = vec![Vec::new(); units.len()];
        for (index, unit) in units.iter().enumerate() {
            if unit.mobile.is_some() {
                continue;
            }
            grid.each_near(unit.pos, WITNESS_M, |entry, _| {
                let other = grid_unit[entry as usize];
                // Buildings may be drawn all the time, so they vouch for nobody.
                let o = &units[other as usize];
                if other as usize != index && o.team == unit.team && !o.building {
                    neighbours[index].push(other);
                }
            });
        }
        let original: Vec<u8> = var.sites.iter().map(|site| site.team).collect();
        let capturable = var
            .sites
            .iter()
            .map(|site| {
                matches!(
                    site.cat.as_str(),
                    "strongpoint" | "assembly_area" | "fuel_factory" | "ammo_factory" | "airfield"
                )
            })
            .collect();
        let count = units.len();
        World {
            looks: vec![None; count],
            evidence: vec![0.0; count],
            absence: Absence::default(),
            friendly_since: None,
            buildings_since: [None; 2],
            site_buildings,
            repair_s: restore.depot_repair_seconds,
            marked: vec![None; original.len()],
            taken_at: vec![f64::NEG_INFINITY; original.len()],
            level,
            variant,
            era,
            my_team,
            units,
            site_units,
            motions,
            owner: original.clone(),
            owner_proof: vec![Proof::None; original.len()],
            occupied_since: vec![None; original.len()],
            original,
            capturable,
            neighbours,
            grid,
            grid_unit,
            offset: V2(0.0, 0.0),
            pending: VecDeque::new(),
            recent_vanish: VecDeque::new(),
            detect_loss_s: var.detect_loss_s,
        }
    }

    /// Pairs map icons with fixed units: nearest pairs first, each icon and
    /// each unit at most once. `icons` are positions with the icon's team when
    /// its colour tells. Returns, per icon, the unit and whether the icon
    /// belongs to the other team (an occupier at a capturable site).
    pub fn assign(&self, icons: &[(V2, Option<u8>)]) -> Vec<Option<(u32, bool)>> {
        self.assign_kinds(icons, &[])
    }

    /// Like `assign`; `structure[i]` = the icon itself says it is a building.
    pub fn assign_kinds(
        &self,
        icons: &[(V2, Option<u8>)],
        structure: &[bool],
    ) -> Vec<Option<(u32, bool)>> {
        let mut pairs: Vec<(f64, usize, u32, bool)> = Vec::new();
        for (ii, (raw, team)) in icons.iter().enumerate() {
            let is_structure = structure.get(ii).copied().unwrap_or(false);
            let position = &raw.sub(self.offset);
            self.grid.each_near(*position, MATCH_APPROX_M, |entry, d| {
                let index = self.grid_unit[entry as usize];
                let unit = &self.units[index as usize];
                if d > if unit.approx { MATCH_APPROX_M } else { MATCH_M } {
                    return;
                }
                let foreign = team.is_some_and(|t| t != unit.team);
                if foreign && (!self.capturable[unit.site as usize] || unit.building) {
                    return;
                }
                // a building's icon is a building, a vehicle's icon is not
                if is_structure != unit.building {
                    return;
                }
                // A destroyed unit comes back exactly on its spot; a vehicle
                // merely driving past (a column reaching a depot) must not revive it.
                let dead = unit.status == Status::Destroyed;
                if dead && d > REVIVE_M {
                    return;
                }
                pairs.push((
                    d + if foreign { FOREIGN_PENALTY_M } else { 0.0 } + if dead { REVIVE_M } else { 0.0 },
                    ii,
                    index,
                    foreign,
                ));
            });
        }
        pairs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let mut result = vec![None; icons.len()];
        let mut taken = vec![false; self.units.len()];
        for (_, ii, index, foreign) in pairs {
            if result[ii].is_some() || taken[index as usize] {
                continue;
            }
            taken[index as usize] = true;
            result[ii] = Some((index, foreign));
        }
        result
    }

    /// Which icon names stand for buildings, judged by where they are: names
    /// whose icons mostly sit exactly on depot buildings.
    pub fn building_names<'a>(&self, icons: impl Iterator<Item = (V2, &'a str)>) -> Vec<String> {
        let spots: Vec<V2> = self.units.iter().filter(|u| u.building).map(|u| u.pos).collect();
        let mut tally: HashMap<&str, (u32, u32)> = HashMap::new();
        for (position, name) in icons {
            let here = position.sub(self.offset);
            let entry = tally.entry(name).or_insert((0, 0));
            entry.1 += 1;
            entry.0 += u32::from(spots.iter().any(|p| p.dist(here) < 25.0));
        }
        tally
            .into_iter()
            .filter(|(_, (at, all))| *at >= 4 && at * 2 >= *all)
            .map(|(name, _)| name.to_string())
            .collect()
    }

    /// Learns the map-wide shift from this frame's matched (icon, unit) pairs.
    pub fn learn_offset(&mut self, pairs: &[(V2, u32)]) {
        if pairs.len() < 8 {
            return;
        }
        let mut dx: Vec<f64> = pairs
            .iter()
            .map(|(p, i)| p.0 - self.units[*i as usize].pos.0)
            .collect();
        let mut dz: Vec<f64> = pairs
            .iter()
            .map(|(p, i)| p.1 - self.units[*i as usize].pos.1)
            .collect();
        dx.sort_by(|a, b| a.partial_cmp(b).unwrap());
        dz.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let median = V2(dx[dx.len() / 2], dz[dz.len() / 2]);
        self.offset = self.offset.lerp(median, 0.3);
    }

    /// Kept for callers that match one icon at a time.
    pub fn match_icon(&self, position: V2, team: Option<u8>) -> Option<u32> {
        self.assign(&[(position, team)])[0]
            .filter(|(_, foreign)| !foreign)
            .map(|(index, _)| index)
    }

    /// Ships are placed on their routes from the battle clock until one is seen.
    pub fn place_ships(&mut self, battle_t: Option<f64>, now: f64) {
        for motion in &mut self.motions {
            if motion.anchored || (motion.timed && battle_t.is_some()) {
                continue;
            }
            match battle_t {
                Some(t) => {
                    motion.s_ref = (motion.speed * t).rem_euclid(motion.path.length().max(1.0));
                    motion.t_ref = now;
                    motion.timed = true;
                }
                None if motion.t_ref == 0.0 => motion.t_ref = now,
                None => {}
            }
        }
        for unit in &mut self.units {
            if let (Some(mi), true) = (unit.mobile, unit.status != Status::Destroyed) {
                unit.pos = self.motions[mi as usize].at(now).0;
            }
        }
    }

    /// Pairs leftover icons with ships. Returns, per icon, the ship's unit index.
    pub fn assign_ships(&self, icons: &[(V2, Option<u8>)], now: f64) -> Vec<Option<u32>> {
        let mut pairs: Vec<(f64, usize, u32)> = Vec::new();
        for (index, unit) in self.units.iter().enumerate() {
            let Some(mi) = unit.mobile else { continue };
            if unit.status == Status::Destroyed {
                continue;
            }
            let motion = &self.motions[mi as usize];
            let predicted = motion.at(now).0;
            let since = if unit.seen_at.is_finite() {
                now - unit.seen_at
            } else {
                f64::INFINITY
            };
            // Close to where it should be, or anywhere on its route while its
            // position is still only a guess.
            let gate = if motion.anchored {
                1500.0 + 20.0 * since.min(600.0)
            } else {
                f64::INFINITY
            };
            for (ii, (position, team)) in icons.iter().enumerate() {
                if team.is_some_and(|t| t != unit.team) {
                    continue;
                }
                let off_route = motion.path.project(*position).1;
                if off_route > 900.0 {
                    continue;
                }
                let d = position.dist(predicted);
                if d <= gate {
                    pairs.push((
                        if motion.anchored {
                            d
                        } else {
                            off_route + d * 0.05
                        },
                        ii,
                        index as u32,
                    ));
                }
            }
        }
        pairs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let mut result = vec![None; icons.len()];
        let mut taken = vec![false; self.units.len()];
        for (_, ii, index) in pairs {
            if result[ii].is_none() && !taken[index as usize] {
                taken[index as usize] = true;
                result[ii] = Some(index);
            }
        }
        result
    }

    /// A ship was seen at `position`: fix its place on the route and learn its speed.
    pub fn see_ship(&mut self, index: u32, position: V2, now: f64) -> bool {
        if let Some(mi) = self.units[index as usize].mobile {
            let motion = &mut self.motions[mi as usize];
            let length = motion.path.length().max(1.0);
            let (s_obs, _, _) = motion.path.project(position);
            if let Some((s_prev, t_prev)) = motion.last_obs {
                let dt = now - t_prev;
                if dt >= 8.0 {
                    let ds = (s_obs - s_prev).rem_euclid(length);
                    let speed = ds / dt;
                    if (0.5..35.0).contains(&speed) {
                        motion.speed = motion.speed * 0.6 + speed * 0.4;
                    }
                    motion.last_obs = Some((s_obs, now));
                }
            } else {
                motion.last_obs = Some((s_obs, now));
            }
            motion.s_ref = s_obs;
            motion.t_ref = now;
            motion.anchored = true;
        }
        self.units[index as usize].pos = position;
        self.see(index, now)
    }

    /// Updates who holds each capturable site from this frame's occupiers:
    /// `occupiers[site] = Some((team, icons))`, `owner_seen[site]` = owner's
    /// units on the map there now. Returns sites that changed hands.
    pub fn update_owners(
        &mut self,
        occupiers: &HashMap<u16, (u8, u32)>,
        now: f64,
    ) -> Vec<(u16, u8)> {
        let mut changed = Vec::new();
        for site in 0..self.owner.len() {
            if !self.capturable[site] || self.owner_proof[site] == Proof::Manual {
                continue;
            }
            let owner_visible = self.site_units[site].iter().any(|&i| {
                let unit = &self.units[i as usize];
                unit.team == self.owner[site] && unit.visible(now)
            });
            let size = self.site_units[site].len() as u32;
            match occupiers.get(&(site as u16)) {
                Some(&(team, count))
                    if team != self.owner[site]
                        && !owner_visible
                        && count >= size.min(2).max(1) =>
                {
                    let since = match self.occupied_since[site] {
                        Some((t, at)) if t == team => at,
                        _ => {
                            self.occupied_since[site] = Some((team, now));
                            now
                        }
                    };
                    if now - since >= CAPTURE_HOLD_S {
                        self.taken_at[site] = now;
                        self.set_owner(site as u16, team, Proof::Confirmed, now);
                        changed.push((site as u16, team));
                    }
                }
                _ => self.occupied_since[site] = None,
            }
        }
        changed
    }

    /// The game's own marker at a site (a strongpoint's zone, a runway) wears
    /// the colour of whoever holds it, also when that changed before the app
    /// joined. Returns the sites that turn out to have changed hands.
    pub fn see_markers(&mut self, markers: &[(V2, u8, bool)], sites: &[crate::pack::Site], now: f64) -> Vec<(u16, u8)> {
        let mut changed = Vec::new();
        for &(position, team, zone) in markers {
            let mut best: Option<(f64, usize)> = None;
            for (si, site) in sites.iter().enumerate() {
                if !self.capturable[si] || (site.cat == "strongpoint") != zone {
                    continue;
                }
                let spot = site
                    .rw
                    .iter()
                    .map(|r| V2((r[0] + r[2]) / 2.0, (r[1] + r[3]) / 2.0).dist(position))
                    .fold(site.p.dist(position), f64::min);
                if spot < if zone { 150.0 } else { 250.0 } && best.map_or(true, |b| spot < b.0) {
                    best = Some((spot, si));
                }
            }
            let Some((_, si)) = best else { continue };
            let since = match self.marked[si] {
                Some((t, at)) if t == team => at,
                _ => {
                    self.marked[si] = Some((team, now));
                    now
                }
            };
            let settled = now - since >= CAPTURE_HOLD_S && now - self.taken_at[si] > 60.0;
            if settled && team != self.owner[si] && self.owner_proof[si] != Proof::Manual {
                // What stands there now is that side's garrison, seen or not.
                self.set_owner(si as u16, team, Proof::Confirmed, now);
                for &index in self.site_units[si].iter().chain(&self.site_buildings[si]) {
                    let unit = &mut self.units[index as usize];
                    unit.status = Status::Unknown;
                    unit.proof = Proof::None;
                    unit.seen_at = f64::NEG_INFINITY;
                    unit.streak_from = f64::NEG_INFINITY;
                    self.looks[index as usize] = None;
                self.evidence[index as usize] = 0.0;
                }
                changed.push((si as u16, team));
            }
        }
        changed
    }

    /// Hands a site to `team`. Its garrison is now that team's units.
    pub fn set_owner(&mut self, site: u16, team: u8, proof: Proof, now: f64) {
        let si = site as usize;
        if si >= self.owner.len() {
            return;
        }
        let flipped = self.owner[si] != team;
        self.owner[si] = team;
        self.owner_proof[si] = if team == self.original[si] && proof == Proof::Manual {
            Proof::None
        } else {
            proof
        };
        self.occupied_since[si] = None;
        if flipped {
            for &index in self.site_buildings[si].iter() {
                let unit = &mut self.units[index as usize];
                unit.team = team;
                unit.status = Status::Unknown;
                unit.proof = Proof::None;
                unit.destroyed_at = None;
                unit.lost_at = None;
                unit.by_absence = false;
            }
            for &index in &self.site_units[si] {
                let unit = &mut self.units[index as usize];
                unit.by_absence = false;
                unit.team = team;
                unit.status = if proof == Proof::Manual {
                    Status::Unknown
                } else {
                    Status::Alive
                };
                unit.proof = if proof == Proof::Manual {
                    Proof::None
                } else {
                    Proof::Confirmed
                };
                unit.destroyed_at = None;
                unit.lost_at = None;
                if proof != Proof::Manual {
                    unit.seen_at = now;
                    unit.streak_from = now;
                }
            }
        }
    }

    /// Records that a unit is on the map right now.
    pub fn see(&mut self, index: u32, now: f64) -> bool {
        let unit = &mut self.units[index as usize];
        if now - unit.seen_at > 1.6 {
            unit.streak_from = now;
        }
        unit.seen_at = now;
        unit.lost_at = None;
        let was_destroyed = unit.status == Status::Destroyed;
        let false_call = was_destroyed && unit.by_absence;
        unit.status = Status::Alive;
        unit.proof = Proof::Confirmed;
        unit.destroyed_at = None;
        unit.by_absence = false;
        let (site, building) = (unit.site as usize, unit.building);
        if false_call {
            self.absence.wrong += 1;
        }
        if was_destroyed && building && self.site_buildings[site].first() == Some(&index) {
            self.guards_return(site);
        }
        was_destroyed
    }

    /// A repaired depot gets all its guards back.
    fn guards_return(&mut self, site: usize) {
        for &index in &self.site_units[site] {
            let unit = &mut self.units[index as usize];
            if unit.status == Status::Destroyed && unit.proof != Proof::Manual {
                unit.status = Status::Unknown;
                unit.proof = Proof::None;
                unit.destroyed_at = None;
                unit.by_absence = false;
                self.looks[index as usize] = None;
                self.evidence[index as usize] = 0.0;
            }
        }
    }

    /// When a destroyed unit is due back: (latest moment, whether the time of
    /// its destruction is really known).
    fn due(&self, unit: &Unit) -> Option<(f64, bool)> {
        let own = |u: &Unit, after: f64| Some((u.gone_by + after, u.destroyed_at.is_some()));
        if let Some(after) = unit.restore_s {
            return own(unit, after);
        }
        // guards wait for their depot's building
        let main = self.site_buildings[unit.site as usize].first()?;
        let building = &self.units[*main as usize];
        if unit.building || building.status != Status::Destroyed {
            return None;
        }
        own(building, building.restore_s.unwrap_or(self.repair_s))
    }

    /// Forgets destroyed units whose time to return has passed.
    fn bring_back(&mut self, now: f64) {
        let due: Vec<u32> = (0..self.units.len() as u32)
            .filter(|&i| {
                let unit = &self.units[i as usize];
                unit.status == Status::Destroyed
                    && unit.proof != Proof::Manual
                    && self.due(unit).is_some_and(|(at, _)| now > at + 8.0)
            })
            .collect();
        for index in due {
            let unit = &mut self.units[index as usize];
            unit.status = Status::Unknown;
            unit.proof = Proof::None;
            unit.destroyed_at = None;
            unit.by_absence = false;
            unit.lost_at = None;
            let (site, building) = (unit.site as usize, unit.building);
            self.looks[index as usize] = None;
            self.evidence[index as usize] = 0.0;
            if building && self.site_buildings[site].first() == Some(&index) {
                self.guards_return(site);
            }
        }
    }

    /// How well a unit's surroundings are on the map right now: 0 = not at
    /// all, 1 = something nearby is, 2 = close by or on several sides.
    fn coverage(&self, index: u32, now: f64) -> u8 {
        let here = self.units[index as usize].pos;
        let mut seen: [V2; 6] = [V2(0.0, 0.0); 6];
        let mut n = 0;
        for &other in &self.neighbours[index as usize] {
            let o = &self.units[other as usize];
            if !o.visible(now) {
                continue;
            }
            let offset = o.pos.sub(here);
            if offset.len() < 150.0 {
                return 2;
            }
            let dir = offset.unit();
            if seen[..n].iter().any(|d| d.0 * dir.0 + d.1 * dir.1 < 0.0) {
                return 2;
            }
            if n < seen.len() {
                seen[n] = dir;
                n += 1;
            }
        }
        u8::from(n > 0)
    }

    /// Sites that lie between enemy units currently on the map: whatever sees
    /// those all around sees the site too, even if nothing of it is left.
    fn surrounded(&self, now: f64) -> Vec<bool> {
        let shown: Vec<V2> = self
            .units
            .iter()
            .filter(|u| u.team != self.my_team && !u.building && u.mobile.is_none() && u.visible(now))
            .map(|u| u.pos)
            .collect();
        self.site_units
            .iter()
            .zip(&self.site_buildings)
            .map(|(units, buildings)| {
                let Some(&first) = buildings.first().or(units.first()) else { return false };
                let here = &self.units[first as usize];
                if here.team == self.my_team || here.mobile.is_some() {
                    return false;
                }
                let mut angles: Vec<f64> = shown
                    .iter()
                    .map(|p| p.sub(here.pos))
                    .filter(|d| (150.0..WIDE_M).contains(&d.len()))
                    .map(|d| d.1.atan2(d.0))
                    .collect();
                if angles.len() < 3 {
                    return false;
                }
                angles.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let around = angles[0] + std::f64::consts::TAU - angles[angles.len() - 1];
                let gap = angles.windows(2).map(|w| w[1] - w[0]).fold(around, f64::max);
                gap < 2.9 // radians: just under half a turn
            })
            .collect()
    }

    /// Units that should be on the map and are not. Returns those now
    /// considered destroyed.
    fn missing(&mut self, now: f64) -> Vec<u32> {
        // Is everything friendly being sent, and are buildings drawn at all?
        let (mut mine, mut mine_seen) = (0u32, 0u32);
        let mut built = [(0u32, 0u32, 0u32); 2]; // (all, seen, seen with nothing else of the depot seen)
        for unit in &self.units {
            let enemy = usize::from(unit.team != self.my_team);
            if unit.building {
                built[enemy].0 += 1;
                if unit.visible(now) {
                    built[enemy].1 += 1;
                    let alone = !self.site_units[unit.site as usize]
                        .iter()
                        .any(|&i| self.units[i as usize].visible(now));
                    built[enemy].2 += u32::from(alone);
                }
            } else if enemy == 0 && unit.mobile.is_none() {
                mine += 1;
                mine_seen += u32::from(unit.visible(now));
            }
        }
        let hold = |since: &mut Option<f64>, on: bool| match (*since, on) {
            (None, true) => *since = Some(now),
            (Some(_), false) => *since = None,
            _ => {}
        };
        hold(&mut self.friendly_since, mine >= 8 && mine_seen * 4 >= mine);
        hold(&mut self.buildings_since[0], built[0].1 >= 3 && built[0].1 * 5 >= built[0].0);
        // Enemy buildings drawn far from anything the team sees: they are always drawn.
        hold(&mut self.buildings_since[1], built[1].2 >= 4 && built[1].1 * 4 >= built[1].0);
        let known_buildings = self.units.iter().filter(|u| u.building && u.team != self.my_team && u.seen_at.is_finite()).count() >= 3;
        let long = |since: Option<f64>, s: f64| since.is_some_and(|at| now - at >= s);

        let wait = self.absence.wait();
        let surrounded = self.surrounded(now);
        let mut gone = Vec::new();
        for index in 0..self.units.len() as u32 {
            let i = index as usize;
            if self.units[i].mobile.is_some() {
                continue;
            }
            let friendly = self.units[i].team == self.my_team;
            let visible = self.units[i].visible(now);
            let building = self.units[i].building;
            if friendly || (building && long(self.buildings_since[1], 20.0)) {
                let sent = if friendly && !building { self.friendly_since } else { self.buildings_since[usize::from(!friendly)] };
                let unit = &self.units[i];
                if !visible && unit.status != Status::Destroyed && long(sent, 8.0) && now - unit.seen_at > 6.0 {
                    gone.push(index);
                }
                continue;
            }
            // an enemy unit: judged by whether its surroundings are on the map
            let close = self.coverage(index, now);
            let cover = if close < 2 && surrounded[self.units[i].site as usize] { 1 } else { close };
            if cover == 0 {
                if let Some(look) = self.looks[i].filter(|l| now - l.last > 3.0) {
                    // several passes that each fell a little short add up
                    self.evidence[i] += look.credit.min(0.6);
                    self.looks[i] = None;
                }
                continue;
            }
            let streak = self.units[i].streak_from;
            let look = self.looks[i].get_or_insert(Look { from: now, last: now, seen: false, credit: 0.0 });
            look.last = now;
            if visible {
                look.credit = 0.0;
                self.evidence[i] = 0.0;
                if !look.seen {
                    look.seen = true;
                    if cover == 2 && !building {
                        self.absence.learn((streak - look.from).max(0.0));
                    }
                }
                continue;
            }
            let unit = &self.units[i];
            if unit.status == Status::Destroyed || (building && !known_buildings) {
                continue;
            }
            // One neighbour far to one side says little: the edge of what the
            // team sees may run between the two.
            let needed = if cover == 2 {
                wait
            } else if surrounded[unit.site as usize] {
                wait * 1.8
            } else {
                wait * 3.0
            };
            look.credit = (now - look.from.max(unit.seen_at)) / needed;
            if look.credit >= 1.0 || (look.credit >= 0.3 && look.credit + self.evidence[i] >= 1.0) {
                self.evidence[i] = 0.0;
                gone.push(index);
            }
        }
        gone
    }

    /// A neighbour that was visible before the unit vanished and still is.
    fn witnessed(&self, index: u32, lost_at: f64, now: f64) -> bool {
        self.neighbours[index as usize].iter().any(|&other| {
            let o = &self.units[other as usize];
            o.visible(now) && o.streak_from <= lost_at
        })
    }

    /// Call once per frame after all `see` calls. Returns units whose state
    /// changed to destroyed.
    pub fn settle(&mut self, now: f64) -> Vec<u32> {
        let mut changed = Vec::new();
        self.bring_back(now);
        // newly vanished
        for index in 0..self.units.len() {
            let unit = &mut self.units[index];
            if unit.lost_at.is_none()
                && unit.seen_at.is_finite()
                && !unit.visible(now)
                && unit.status == Status::Alive
            {
                unit.lost_at = Some(unit.seen_at);
                self.recent_vanish.push_back((index as u32, unit.seen_at));
            }
        }
        while self
            .recent_vanish
            .front()
            .is_some_and(|(_, at)| now - at > 120.0)
        {
            self.recent_vanish.pop_front();
        }
        while self
            .pending
            .front()
            .is_some_and(|kill| now - kill.at > 900.0)
        {
            self.pending.pop_front();
        }

        // kill-feed lines still waiting for their icon to disappear
        let mut resolved = Vec::new();
        for (pi, kill) in self.pending.iter().enumerate() {
            if now - kill.at > PAIR_S + WITNESS_HOLD_S + 2.0 {
                continue;
            }
            if let Some(index) = self.vanished_candidate(&kill.ids, kill.team, kill.at, now) {
                if !resolved.iter().any(|(_, taken)| *taken == index) {
                    resolved.push((pi, index));
                }
            }
        }
        for (pi, index) in resolved.into_iter().rev() {
            self.pending.remove(pi);
            self.destroy(index, Proof::Confirmed, now);
            changed.push(index);
        }

        // vanished while neighbours stayed visible
        let wait = self.detect_loss_s + 5.0;
        for index in 0..self.units.len() {
            let unit = &self.units[index];
            let Some(lost_at) = unit.lost_at else {
                continue;
            };
            if unit.status != Status::Alive {
                continue;
            }
            let friendly = unit.team == self.my_team;
            // Friendly ground units are always sent, so a short absence is enough.
            let patience = match (friendly, unit.mobile.is_some()) {
                (true, true) => 8.0,
                (true, false) => 4.0,
                _ => wait,
            };
            if now - lost_at < patience {
                continue;
            }
            if !(friendly || self.witnessed(index as u32, lost_at, now)) {
                continue;
            }
            // A waiting kill-feed line for this unit type makes it certain.
            let proof = self.claim_kill(index as u32, lost_at - 120.0, lost_at + 120.0);
            self.destroy(index as u32, proof, now);
            changed.push(index as u32);
        }

        // missing although it should be on the map, perhaps since before the app joined
        for index in self.missing(now) {
            let seen_at = self.units[index as usize].seen_at;
            let known = seen_at.is_finite();
            let proof = self.claim_kill(index, seen_at - 5.0, now);
            self.destroy(index, proof, now);
            let unit = &mut self.units[index as usize];
            if proof == Proof::Likely {
                unit.by_absence = true;
                self.absence.calls += 1;
                if !known {
                    unit.destroyed_at = None; // nobody saw when
                }
            }
            changed.push(index);
        }

        changed.extend(self.same_blast(now));

        // Process of elimination: as many open kills of a type as there are
        // units of it that nobody has seen alive since. Then it was those.
        let ripe: Vec<PendingKill> = self
            .pending
            .iter()
            .filter(|kill| now - kill.at >= self.detect_loss_s + 5.0)
            .cloned()
            .collect();
        let mut done: Vec<(Vec<String>, Option<u8>)> = Vec::new();
        for kill in &ripe {
            let key = (kill.ids.clone(), kill.team);
            if done.contains(&key) {
                continue;
            }
            let same: Vec<f64> = ripe.iter().filter(|k| k.ids == kill.ids && k.team == kill.team).map(|k| k.at).collect();
            let latest = same.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let candidates: Vec<u32> = (0..self.units.len() as u32)
                .filter(|&i| {
                    let unit = &self.units[i as usize];
                    self.fits(unit, &kill.ids, kill.team) && unit.status != Status::Destroyed
                })
                .collect();
            let possible: Vec<u32> = candidates
                .iter()
                .copied()
                .filter(|&i| self.units[i as usize].seen_at < latest + 1.0)
                .collect();
            if candidates.len() > possible.len() && possible.len() == same.len() {
                self.pending.retain(|k| !(k.ids == kill.ids && k.team == kill.team && now - k.at >= self.detect_loss_s + 5.0));
                for index in possible {
                    self.destroy(index, Proof::Likely, now);
                    changed.push(index);
                }
            }
            done.push(key);
        }
        changed
    }

    /// One big bomb writes many kill-feed lines at once. Where some of its
    /// victims are known, the others stood nearby: an open line is settled
    /// when its type has no more candidates there than there are such lines.
    fn same_blast(&mut self, now: f64) -> Vec<u32> {
        let mut changed = Vec::new();
        let recent: Vec<PendingKill> = self
            .pending
            .iter()
            .filter(|k| (3.0..90.0).contains(&(now - k.at)))
            .cloned()
            .collect();
        let mut done: Vec<(Vec<String>, i64)> = Vec::new();
        for kill in &recent {
            let key = (kill.ids.clone(), kill.at.round() as i64);
            if done.contains(&key) {
                continue;
            }
            done.push(key);
            let hit: Vec<V2> = self
                .units
                .iter()
                .filter(|u| u.mobile.is_none())
                .filter(|u| {
                    let when = match u.status {
                        Status::Destroyed if !u.by_absence => u.destroyed_at,
                        _ => u.lost_at,
                    };
                    when.is_some_and(|at| (at - kill.at).abs() < BLAST_S)
                })
                .map(|u| u.pos)
                .collect();
            // One loss at the same moment may be chance; a building's guards are not.
            let building = self.units.iter().any(|u| u.building && kill.ids.contains(&u.id));
            if hit.len() < if building { 1 } else { 2 } {
                continue;
            }
            let near: Vec<u32> = (0..self.units.len() as u32)
                .filter(|&i| {
                    let unit = &self.units[i as usize];
                    self.fits(unit, &kill.ids, kill.team)
                        && unit.status != Status::Destroyed
                        && unit.seen_at < kill.at + 1.0
                        && hit.iter().filter(|p| p.dist(unit.pos) < if building { 400.0 } else { BLAST_M }).count() * 2 >= hit.len()
                })
                .collect();
            let lines = self
                .pending
                .iter()
                .filter(|k| k.ids == kill.ids && k.team == kill.team && (k.at - kill.at).abs() < BLAST_S)
                .count();
            if near.is_empty() || near.len() > lines {
                continue;
            }
            for index in near {
                self.claim_kill(index, kill.at - BLAST_S, kill.at + BLAST_S);
                self.destroy(index, Proof::Confirmed, now);
                let unit = &mut self.units[index as usize];
                unit.destroyed_at = Some(kill.at);
                unit.gone_by = kill.at;
                changed.push(index);
            }
        }
        changed
    }

    /// The unit a kill-feed line at `kill_at` most plausibly refers to, among
    /// units of the named type that have just left the map.
    fn vanished_candidate(&self, ids: &[String], team: Option<u8>, kill_at: f64, now: f64) -> Option<u32> {
        let mut near: Vec<(u32, f64)> = self
            .recent_vanish
            .iter()
            .filter(|(index, at)| {
                let unit = &self.units[*index as usize];
                (kill_at - at).abs() < PAIR_S
                    && self.fits(unit, ids, team)
                    && unit.status == Status::Alive
                    && unit.lost_at.is_some()
            })
            .map(|(index, at)| (*index, *at))
            .collect();
        near.sort_by(|a, b| {
            (kill_at - a.1)
                .abs()
                .partial_cmp(&(kill_at - b.1).abs())
                .unwrap()
        });
        for &(index, at) in &near {
            let unit = &self.units[index as usize];
            // Friendly units are always on the map, so vanishing is enough.
            if unit.team == self.my_team && now - at >= 1.6 {
                return Some(index);
            }
            if now - at >= WITNESS_HOLD_S && self.witnessed(index, at, now) {
                return Some(index);
            }
        }
        // A unit with no neighbours (or a ship) can only be judged by timing.
        if let [(index, at)] = near[..] {
            let lone = self.neighbours[index as usize].is_empty()
                || self.units[index as usize].mobile.is_some();
            if lone && (kill_at - at).abs() < 4.0 && now - at >= WITNESS_HOLD_S {
                return Some(index);
            }
        }
        None
    }

    fn destroy(&mut self, index: u32, proof: Proof, now: f64) {
        let unit = &mut self.units[index as usize];
        unit.status = Status::Destroyed;
        unit.proof = proof;
        let at = unit.lost_at.unwrap_or(now);
        unit.destroyed_at = Some(at);
        unit.gone_by = at;
        unit.by_absence = false;
        unit.lost_at = None;
    }

    /// Whether a kill-feed line can mean this unit.
    fn fits(&self, unit: &Unit, ids: &[String], team: Option<u8>) -> bool {
        team.map_or(true, |t| t == unit.team) && ids.contains(&unit.id)
    }

    /// Uses up an open kill-feed line for this unit from the given time span:
    /// then its destruction is certain.
    fn claim_kill(&mut self, index: u32, from: f64, to: f64) -> Proof {
        let unit = &self.units[index as usize];
        match self
            .pending
            .iter()
            .position(|kill| self.fits(unit, &kill.ids, kill.team) && kill.at >= from && kill.at <= to)
        {
            Some(pi) => {
                self.pending.remove(pi);
                Proof::Confirmed
            }
            None => Proof::Likely,
        }
    }

    /// Feeds one kill-feed line that names a unit type.
    /// `team` is the victim's side when the line tells.
    pub fn kill_feed(
        &mut self,
        ids: &[String],
        team: Option<u8>,
        now: f64,
        core: &crate::pack::Core,
    ) -> KillOutcome {
        let name = ids
            .first()
            .map(|id| core.name_of(id).to_string())
            .unwrap_or_default();
        let candidates: Vec<u32> = (0..self.units.len() as u32)
            .filter(|&i| {
                let unit = &self.units[i as usize];
                self.fits(unit, ids, team)
                    && !(unit.status == Status::Destroyed && unit.proof != Proof::Likely)
            })
            .collect();
        if candidates.is_empty() {
            return KillOutcome::NotFixed;
        }
        // An earlier "likely" call for this type is now confirmed.
        if let Some(&index) = candidates.iter().find(|&&i| {
            let unit = &self.units[i as usize];
            unit.status == Status::Destroyed
                && unit.proof == Proof::Likely
                && unit.destroyed_at.is_some_and(|at| (now - at).abs() < 60.0)
        }) {
            self.units[index as usize].proof = Proof::Confirmed;
            return KillOutcome::Located(self.units[index as usize].site, name);
        }
        let alive: Vec<u32> = candidates
            .iter()
            .copied()
            .filter(|&i| self.units[i as usize].status != Status::Destroyed)
            .collect();
        let pick = if alive.len() == 1 {
            Some(alive[0])
        } else {
            self.vanished_candidate(ids, team, now, now)
        };
        match pick {
            Some(index) => {
                self.destroy(index, Proof::Confirmed, now);
                KillOutcome::Located(self.units[index as usize].site, name)
            }
            None => {
                self.pending.push_back(PendingKill {
                    ids: ids.to_vec(),
                    at: now,
                    team,
                });
                KillOutcome::Unlocated(name)
            }
        }
    }

    pub fn unlocated_kills(&self) -> usize {
        self.pending.len()
    }

    /// For each kill-feed line not yet tied to a unit: the units it can still
    /// be, i.e. of the named type, not destroyed, and not seen alive since.
    pub fn suspects(&self, now: f64) -> Vec<(String, f64, Vec<u32>)> {
        self.pending
            .iter()
            .map(|kill| {
                let units = (0..self.units.len() as u32)
                    .filter(|&i| {
                        let unit = &self.units[i as usize];
                        self.fits(unit, &kill.ids, kill.team)
                            && unit.status != Status::Destroyed
                            && unit.seen_at < kill.at + 1.0
                            && !unit.visible(now)
                    })
                    .collect();
                (
                    kill.ids.first().cloned().unwrap_or_default(),
                    now - kill.at,
                    units,
                )
            })
            .collect()
    }

    /// Manual mark for a whole site or one unit of it.
    pub fn mark(&mut self, site: u16, slot: Option<u16>, destroyed: Option<bool>, now: f64) {
        for unit in self
            .units
            .iter_mut()
            .filter(|u| u.site == site && slot.map_or(true, |s| s == u.slot))
        {
            match destroyed {
                Some(true) => {
                    unit.status = Status::Destroyed;
                    unit.proof = Proof::Manual;
                    unit.destroyed_at = Some(now);
                    unit.gone_by = now;
                }
                Some(false) => {
                    unit.status = Status::Alive;
                    unit.proof = Proof::Manual;
                    unit.destroyed_at = None;
                }
                None => {
                    unit.status = Status::Unknown;
                    unit.proof = Proof::None;
                    unit.destroyed_at = None;
                }
            }
            unit.lost_at = None;
            unit.by_absence = false;
        }
    }

    /// Seconds until a destroyed unit may come back, if the mission restores it.
    pub fn restore_eta(&self, unit: &Unit, now: f64) -> Option<f64> {
        if unit.status != Status::Destroyed {
            return None;
        }
        self.due(unit).filter(|(_, known)| *known).map(|(at, _)| at - now)
    }
}

/// Which side a kill-feed line's killer flies for, read from the vehicle in
/// brackets ("Nick (Su-27) destroyed ..."). The victim is then on the other side.
pub fn killer_team(text: &str, pack: &Pack) -> Option<u8> {
    let verbs = pack.core.hud.verbs.get("ground")?;
    let lower = text.to_lowercase();
    let at = verbs.iter().filter_map(|verb| lower.find(verb.as_str())).min()?;
    let killer = &lower[..at];
    let open = killer.rfind('(')?;
    let vehicle = killer[open + 1..].split(')').next()?.trim();
    if vehicle.len() < 2 {
        return None;
    }
    let mut team = None;
    for (_, country, _, name) in pack.core.vehicles.values() {
        if name.to_lowercase() == vehicle {
            let side = if matches!(country.as_str(), "ussr" | "china") { 1 } else { 2 };
            if team.is_some_and(|t| t != side) {
                return None; // both sides have one
            }
            team = Some(side);
        }
    }
    team
}

/// Reads one kill-feed line. Returns the ids of the destroyed ground unit
/// type, or `None` when the line is not a ground kill we recognise.
pub fn parse_kill(text: &str, pack: &Pack) -> Option<Vec<String>> {
    let lower = text.to_lowercase();
    let hud = &pack.core.hud;
    let verbs = hud.verbs.get("ground").map(Vec::as_slice).unwrap_or(&[]);
    // "<killer> destroyed <victim>": the victim follows the verb.
    let mut victim_part: Option<&str> = None;
    for verb in verbs {
        if let Some(at) = lower.find(verb.as_str()) {
            victim_part = Some(&lower[at + verb.len()..]);
            break;
        }
    }
    let victim = victim_part?
        .trim()
        .trim_matches(|c: char| c == '.' || c == '!' || c == ':')
        .trim();
    if victim.is_empty() {
        return None;
    }
    if let Some(ids) = hud.names.get(victim) {
        return Some(ids.clone());
    }
    // Otherwise the longest known name contained in the victim part.
    hud.names
        .iter()
        .filter(|(name, _)| name.len() >= 3 && victim.contains(name.as_str()))
        .max_by_key(|(name, _)| name.len())
        .map(|(_, ids)| ids.clone())
}
