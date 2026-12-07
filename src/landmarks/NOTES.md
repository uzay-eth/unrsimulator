# UNR Simulator — Landmark Design Notes (Neon B)

All 11 landmarks have been checked against real photographs (cached locally in `.cache/neon-b/refs/`, git-ignored). Every building landmark is constructed procedurally in Three.js from the real OSM footprint (`ctx.building(id).fp`, `holes`, `base`, `eave`, `top`, `roof`, `ridge`) and terrain height (`ctx.heightAt(x, z)`), merged per material finish via `BufferGeometryUtils.mergeGeometries` to stay within **<= 4 draw calls per landmark** and **<= 40 draw calls total**.

Colors are sampled dynamically from `ctx.palette` so landmarks automatically match the campus atmosphere. No official UNR logos, wordmarks, seals, or Wolf Pack artwork are used.

---

## Draw-Call Budget Plan

| # | Landmark | Replaces | Target Draw Calls | Buckets |
|---|---|---|---|---|
| 1 | Morrill Hall | building | 3 | `matte`, `glass`, `metal` |
| 2 | The Quad | `[]` (non-building) | 3 | `matte`, `metal`, `glow` |
| 3 | Mackay School of Mines + John Mackay Statue | building | 3 | `matte`, `glass`, `metal` |
| 4 | Mathewson-IGT Knowledge Center | building | 3 | `matte`, `glass`, `metal` |
| 5 | Joe Crowley Student Union | building | 3 | `matte`, `glass`, `metal` |
| 6 | Mackay Stadium | building(s) | 4 | `matte`, `glass`, `metal`, `glow` |
| 7 | Lawlor Events Center | building | 3 | `matte`, `glass`, `metal` |
| 8 | Fleischmann Planetarium | building | 3 | `matte`, `glass`, `metal` |
| 9 | Manzanita Lake | `[]` (non-building) | 3 | `matte`, `metal`, `glow` |
| 10 | Pennington Student Achievement Center | building | 4 | `matte`, `glass`, `metal`, `glow` |
| 11 | E. L. Wiegand Fitness Center | building | 4 | `matte`, `glass`, `metal`, `glow` |
| **Total** | **11 Landmarks** | | **36 <= 40** | |

---

## Landmark-by-Landmark Architectural Breakdown

### 1. Morrill Hall (`morrill-hall.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Morrill_Hall,_2008-11-08.JPG` (South main front)
  - `https://commons.wikimedia.org/wiki/File:Morrill_Hall,_University_of_Nevada_,_Reno,_Nevada_(3162493782).jpg` (North Quad elevation)
- **Style**: 1885 French Second Empire / Victorian institutional (M.J. Curtis). Anchors the south end of the Quad.
- **Key Features**:
  - Two-story warm red-brick walls over a raised dark-brick basement plinth with small basement vent windows.
  - South facade: recessed center bay flanked by two projecting brick wings; 1-story cream-trimmed wooden porch with balustraded upper balcony & front steps in the central recess; paired segmental-arched tall windows on wings, triple arched windows on center 2nd floor.
  - North (Quad) facade: full-width 5-bay 1-story colonnaded cream wooden veranda with upper balustraded balcony overlooking the Quad lawn.
  - Projecting cream-painted **bracketed cornice** at the 2nd-floor eave all around.
  - Steeply pitched **mansard roof** in warm weathered brownish-tan wood shingles (`#8f7b68` / warm roofTile-tan blend), topped with a flat roof deck and cream cornice rail.
  - Projecting **cream pedimented dormer windows** on the mansard slope (paired arched dormers on south wing faces, single arched dormers on center pavilion and 5 across north Quad side, plus side dormers).
  - Iconic **central square bell cupola / belfry**: mansard-skirted central pavilion rising to a bracketed square cream wooden belfry with Gothic-pointed arched openings on all 4 sides, shallow hipped cap, and a dark bronze bell suspended inside.
- **Colliders**: footprint prism + south entry steps / north veranda porch deck.

### 2. The Quad (`the-quad.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:University_of_Nevada_Quad,_2009-11-08.JPG`
- **Style**: 1908 Jeffersonian "Lawn" between Morrill Hall (south) and Mackay School of Mines (north). Non-building (`replaces: []`).
- **Key Features**:
  - Expansive, completely open central rectangular green lawn preserving the iconic north-south vista from Morrill Hall to Mackay School of Mines.
  - Flanking perimeter walkways along the east, west, north, and south edges with crisp pale stone/concrete curbing.
  - Signature double-flanking **rows of towering mature American elms** lining the east and west perimeter walkways (never blocking the central lawn!), with rich warm green and subtle golden-green collegiate foliage crowns and stately dark trunks.
  - Classic black UNR globe lampposts, wooden-slat & dark-metal campus benches along the paths, and a paved brick/stone north plaza apron tying into the Mackay statue terrace.
- **Colliders**: none blocking walking across the lawn/paths (small cylindrical colliders on elm trunks only if appropriate, kept minimal so players never snag).

### 3. Mackay School of Mines + John Mackay Statue (`mackay-mines.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Mackay_School_of_Mines,_2008-11-08.JPG`
  - `https://commons.wikimedia.org/wiki/File:Mackay_School_of_Mines_Building,_University_of_Nevada,_Reno,_Nevada_(3162493646).jpg`
  - `https://commons.wikimedia.org/wiki/File:John_William_Mackay_statue.jpg`
- **Style**: 1908 Classical / Georgian Revival (McKim, Mead & White / F.J. DeLongchamps). Anchors the north end of the Quad facing south (`+z`).
- **Key Features**:
  - Two-story dark warm red-brick symmetrical wings (3 bays each side of the portico) on a light granite water-table base, topped with a crisp sandstone/limestone cornice.
  - Tall multi-pane ground-floor windows with white/cream mullions and shorter nearly square second-floor windows directly above.
  - Monumental **south central portico**: **four massive smooth sandstone/limestone Tuscan/Doric columns** standing on wide granite steps, carrying a plain architectural entablature/frieze and **triangular stone pediment**; warm paneled wood double entry doors recessed behind.
  - Distinctive **verdigris green patinated copper hipped roof** (`#4e7a69`) with subtle standing-seam ribs.
  - **John W. Mackay Statue** (Gutzon Borglum, 1908): positioned centered directly south of the portico steps on a brick-paved plaza apron. Two-step pale granite base + tapered granite pedestal with bronze relief plaque + dark patinated bronze standing miner figure (right hand raised holding silver ore, left hand resting on a pickaxe grounded at his left boot), flanked by two low polygonal stone markers.
- **Colliders**: footprint prism + portico stairs + statue pedestal (`box` collider).

### 4. Mathewson-IGT Knowledge Center (`knowledge-center.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Mathewson-IGT_Knowledge_Center,_University_of_Nevada_Campus,_Reno,_Nevada.jpg`
  - `https://commons.wikimedia.org/wiki/File:Mathewson-IGT_Knowledge_Center,_University_of_Nevada,_Reno,_Nevada_(3161659371).jpg`
- **Style**: 2008 Collegiate Traditional-Modern library (Dekker/Perich/Sabatini + H+K Architects), 5 stories.
- **Key Features**:
  - Warm red-brick massing with pale limestone/precast base courses, cornice bands, and deep stepped brick piers.
  - **Signature cylindrical red-brick rotunda** on the west/northwest corner: tall double-height recessed dark-glass vertical window slots below, square upper-story windows above, cream precast concrete ring cornice, capped with a **low ribbed dark-bronze/copper dome**.
  - **Grand 4-arch red-brick arcade** along the west plaza facade extending south from the rotunda: massive semicircular brick arches resting on limestone bases with deeply recessed gridded glass curtain wall behind and broad entry steps.
  - Stepped upper clerestory level rising behind the arcade with rhythmic large gridded glass bays framed by brick pilasters and cream stone copings.
  - **Square red-brick corner tower** at the south end of the arcade facade, topped with a **second smaller ribbed metal dome**.
  - Large glazed curtain wall on the north entrance facade facing Joe Crowley Student Union.
- **Colliders**: footprint prism + west arcade/rotunda terrace steps.

### 5. Joe Crowley Student Union (`student-union.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Joe_Crowley_Student_Union,_University_of_Nevada,_Reno,_Nevada_(11142462945).jpg`
- **Style**: 2007 Contemporary collegiate union (WTW Architects + Collaborative Design Studio), 4 stories built into campus hillside.
- **Key Features**:
  - Broad, gently bowed/curved 4-story facade mixing rich **red brick** bays, **cream/off-white precast concrete panels**, expansive gridded glass, and **crisp silver structural steel**.
  - Prominent **central 4-story cream-and-glass projecting pavilion** topped by a wide cantilevered flat silver/white roof plane.
  - Flanking the center entrance: **twin dramatic 2-story cantilevered silver/white entry canopies** supported on slender white/silver columns.
  - Entire **4th-floor clerestory/penthouse band** recessed beneath deep **cantilevered silver roof overhangs** and horizontal metal **brise-soleil sunshade louvers** projecting outward at the roofline and corners.
  - Projecting cantilevered silver metal bay-window volume on the south/west end and curved brick retaining wall hugging the hillside slope.
- **Colliders**: footprint prism + hillside entrance plaza/steps.

### 6. Mackay Stadium (`mackay-stadium.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Mackay_10oct2015.jpg`
  - `https://commons.wikimedia.org/wiki/File:Mackay_Stadium,_University_of_Nevada,_Reno,_Nevada_(11142101473).jpg`
- **Style**: 1966 / 2016 renovated collegiate football stadium (~27,000 seats), NW–SE aligned into the northern campus hillside.
- **Key Features**:
  - Lush green synthetic turf field with crisp white yard lines (every 5/10 yards), hash marks, sidelines, **UNR navy-blue endzones** (no logos/wordmarks/Wolf artwork!), and **yellow slingshot football goalposts** at both ends.
  - Steeply terraced **West and East sideline stands** (concrete risers + silver aluminum bleacher rows + aisles + blue/silver perimeter wall), plus lower **North & South endzone seating**.
  - **Signature 3-tier West Press Box & Suite Tower**: pale warm-concrete facade rising above the west grandstand with continuous horizontal dark-glass suite ribbons, precast concrete spandrels & pilasters, and the unmistakable **gently arched central roof parapet crest**.
  - **North Endzone Scoreboard Tower**: towering dark-navy cabinet with arched top crown and bright lit scoreboard screen mounted on two thick white cylindrical columns (clean geometric blue/silver, zero Wolf logos or sponsor signs).
  - **6 tall slender stadium floodlight towers / press-box light banks** with glowing rectangular floodlight heads.
- **Colliders**: sloped/stepped box colliders for West/East/endzone grandstands, perimeter walls, and press box so the player can walk onto the field and around the stadium.

### 7. Lawlor Events Center (`lawlor-events-center.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Lawlor_Events_Center,_University_of_Nevada,_Reno,_Nevada_(3162493508).jpg`
- **Style**: 1983 Late-Modernist / Brutalist indoor arena (Casazza, Peetz & Associates).
- **Key Features**:
  - Unmistakable **massive monolithic pale warm-concrete cylindrical/oval drum** with crisp vertical architectural panel seams/ribs wrapping the entire upper arena mass.
  - Upper concrete drum **cantilevers outward** over a deeply **recessed dark-glass lower concourse level** supported by rhythmic stout concrete piers around the perimeter.
  - Very low, almost flat shallow crown/ribbed mechanical penthouse roof matching the real silhouette from Virginia Street.
  - **Grand wide exterior concrete staircases** and terraced retaining walls ascending from the campus/south-east approach up to the main concourse plaza, plus entry canopies and flagpole/plaza accents.
- **Colliders**: footprint prism + grand approach staircases.

### 8. Fleischmann Planetarium (`fleischmann-planetarium.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:Fleischmann_Atmospherium_Planetarium.JPG`
  - `https://commons.wikimedia.org/wiki/File:Fleischmann_Planetarium,_University_of_Nevada,_Reno,_Nevada_(11141908115).jpg`
- **Style**: 1963 Mid-Century Modern / Space Age (Raymond M. Hellmann), National Register of Historic Places.
- **Key Features**:
  - Globally unique **hyperbolic paraboloid thin-shell pale concrete roof** (`z(u,v) = h_mid + a*u^2 - b*v^2` over an elliptical/rounded plan!): soars high into sweeping rounded parabolic arch prows at the **south** (main dramatic glass prow) and **north** ends, while swooping gracefully down near the ground at the east and west flanks.
  - Crisp cream/white edge beam along the sweeping rim and pale concrete ribbed/paneled underside.
  - Recessed **curved floor-to-ceiling vertical glass curtain wall** wrapping the soaring south prow (and north glazed lobby) with rhythmic **dark-bronze vertical and horizontal metal mullions** reaching all the way up to the curved concrete shell soffit.
  - Low concrete plinth/retaining curb and circular inner star-theater mass subtly nested under the saddle waist.
- **Colliders**: footprint prism (player can walk up around the prow and beneath the overhanging shell rim).

### 9. Manzanita Lake (`manzanita-lake.js`)
- **Photos checked**:
  - `https://commons.wikimedia.org/wiki/File:UN_RENO.jpg`
  - `https://www.unr.edu/main/images/divisions/administration-finance/arboretum/components/mazanita-lake-banner.jpg`
- **Style**: Historic 1911 campus pond and arboretum sanctuary on the west side of campus. Non-building (`replaces: []`; water polygon drawn by engine from OSM).
- **Key Features**:
  - Continuous **sloped grey river-cobble riprap embankment** and naturally clustered **pale Sierra granite shoreline boulders** tracing the entire perimeter of the OSM lake polygon.
  - **Two iconic central aerating water fountains** rising from dark water nozzles in crisp translucent-white layered spray plumes.
  - Small **timber-and-stone overlook deck / footbridge** along the narrow neck/shore edge for scenic views, plus concrete walkway trim along the east Manzanita Bowl bank.
  - Graceful **weeping willows** (drooping chartreuse-green curtains toward the water), shoreline reeds/shrubs, wooden park benches, dark campus globe lampposts, and a handful of stylised ducks floating near the banks.
- **Colliders**: overlook/bridge deck + small bench boxes (keeps walkways clear).

### 10. William N. Pennington Student Achievement Center (`pennington-sac.js`)
- **Photos checked**:
  - `https://www.unr.edu/global/images/around-campus/PSAC_spring.jpg`
- **Style**: 2016 Contemporary Collegiate (H+K Architects), 3 stories.
- **Key Features**:
  - **Two distinct red-brick and tall corner-glazed wings** flanking a recessed central double-height glass atrium courtyard.
  - Bold **flat dark-grey cantilevered entrance canopy** bridging across the central courtyard on **two tall slender cylindrical metal/concrete columns**.
  - Prominent **3.5-story glazed stair lantern tower** rising beside the west/left wing with a crisp overhanging flat metal roof.
  - **Low-sloped standing-seam dark metal hipped roof** over the east/right wing, with a recessed upper balcony loggia above a large gridded glass bay.
  - Wide **terraced pale concrete amphitheater steps & social seating** out front interspersed with **red-brick planter boxes** with limestone copings and black campus globe lampposts.
- **Colliders**: footprint prism + terraced amphitheater stair blocks.

### 11. E. L. Wiegand Fitness Center (`wiegand-fitness.js`)
- **Photos checked**:
  - `https://www.unr.edu/global/images/around-campus/elwiegand-fitness-center.jpg`
  - `https://www.unr.edu/main/images/divisions/student-services/student-life-services/fitness/components/fitness-center-front.jpeg`
- **Style**: 2017 Modern Athletic & Recreation Center (Hastings+Chivetta + Worthgroup Architects), 4–5 stories.
- **Key Features**:
  - **Sweepingly curved red-brick main facade** facing the campus plaza (east) with rhythmic **tall double-height paired blue-tinted glass curtain-wall bays** framed by wide brick piers and crisp silver-aluminum mullions.
  - **Full-height recessed central vertical glass atrium slot** running up the middle of the facade, crowned at the roofline by an unmistakable **projecting white/silver cantilevered box roof canopy**.
  - Continuous **crisp white/silver horizontal cantilevered entrance awning/canopy** wrapping the ground floor on slender round silver columns, stepping slightly taller over the central glass entry doors.
  - Modern silver composite metal panel accents on upper/side elevations and clean pale concrete terraced entry plaza stairs with low concrete retaining walls and campus globe lampposts.
- **Colliders**: footprint prism + entry plaza terrace & steps.
