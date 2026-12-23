# Credits and notices

**Nuclear Thunder Live** continues two earlier projects:

- [Nuclear Thunder Interactive Map](https://github.com/majorlier/nuclear-thunder-interactive-map) by **majorlier** - the original interactive map. This app uses data that project produces: unit placements, mission rules and unit ranges extracted from the datamine, plus terrain heights, road networks, navigation meshes and tactical map pictures extracted from the game client. Only data is used; the map interface here is new.
- [Nuclear-Escalation-map-with-localhost-app](https://github.com/n0-0one/Nuclear-Escalation-map-with-localhost-app) - the first live version, whose field notes on the game's local web interface shaped this one.

Game data comes from the public [War Thunder Datamine](https://github.com/gszabi99/War-Thunder-Datamine) by gszabi99. The exact revisions used are recorded in `data/manifest.json`.

War Thunder, its maps, vehicle names, vehicle artwork and all extracted game data belong to Gaijin Entertainment. This is an unofficial fan project. It is not affiliated with or endorsed by Gaijin Entertainment.

## Photographs

The game has no picture of these vehicles and ships, so the app shows photographs from Wikimedia Commons. They were cropped, scaled down and converted to WebP; the changed versions of the CC BY-SA photographs are available under the same licence as the original. The list is also in `pipeline/photos/photos.json`.

- [BAL-E003.jpg](https://commons.wikimedia.org/wiki/File:BAL-E003.jpg) - Pliskin - [CC0](https://creativecommons.org/publicdomain/zero/1.0/)
- [3S51 TELAR of 4K51 Rubezh coastal missile system at Park Patriot 01.jpg](https://commons.wikimedia.org/wiki/File:3S51_TELAR_of_4K51_Rubezh_coastal_missile_system_at_Park_Patriot_01.jpg) - Vitaly V. Kuzmin - [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- [RDN mobile misbat.jpg](https://commons.wikimedia.org/wiki/File:RDN_mobile_misbat.jpg) - Marinens Biblioteks Arkiv - attribution required, any use
- [9P78-1 TEL Iskander-M.JPG](https://commons.wikimedia.org/wiki/File:9P78-1_TEL_Iskander-M.JPG) - Boevaya mashina - [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- [PLAN CV-18 Fujian 20250911.jpg](https://commons.wikimedia.org/wiki/File:PLAN_CV-18_Fujian_20250911.jpg) - Japan Ministry of Defense, Joint Staff - [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- [PLANS Kunming (DDG-172) 20211018.jpg](https://commons.wikimedia.org/wiki/File:PLANS_Kunming_%28DDG-172%29_20211018.jpg) - Japan Ministry of Defense, Joint Staff - [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- [PLANS Yiyang (FFG-548) 20151103 2.JPG](https://commons.wikimedia.org/wiki/File:PLANS_Yiyang_%28FFG-548%29_20151103_2.JPG) - U.S. Navy - public domain
- [USS Gerald R. Ford (CVN-78) underway in the Atlantic Ocean on 9 October 2022 (221009-N-TL968-1248).JPG](https://commons.wikimedia.org/wiki/File:USS_Gerald_R._Ford_%28CVN-78%29_underway_in_the_Atlantic_Ocean_on_9_October_2022_%28221009-N-TL968-1248%29.JPG) - U.S. Navy, MC2 Jackson Adkins - public domain
- [USS Nimitz (CVN-68).jpg](https://commons.wikimedia.org/wiki/File:USS_Nimitz_%28CVN-68%29.jpg) - United States Navy - public domain
- [USS Halsey DDG97.jpg](https://commons.wikimedia.org/wiki/File:USS_Halsey_DDG97.jpg) - U.S. Navy, MC3 James R. Evans - public domain
- [USS Oliver Hazard Perry FFG-7.jpg](https://commons.wikimedia.org/wiki/File:USS_Oliver_Hazard_Perry_FFG-7.jpg) - U.S. Navy, PHC Francavillo - public domain
- [M35A2 with winch.jpg](https://commons.wikimedia.org/wiki/File:M35A2_with_winch.jpg) - Guy.cooper - [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)
- [M923 (cropped).jpg](https://commons.wikimedia.org/wiki/File:M923_%28cropped%29.jpg) - U.S. Air Force - public domain
- [HEMTT M978A4 Colorado National Guard.jpg](https://commons.wikimedia.org/wiki/File:HEMTT_M978A4_Colorado_National_Guard.jpg) - U.S. National Guard, Tech. Sgt. Wolfram M. Stumpf - public domain
- [ZIL-131 fuel truck.JPEG](https://commons.wikimedia.org/wiki/File:ZIL-131_fuel_truck.JPEG) - U.S. DoD, Don S. Montgomery - public domain
- [ZiL 131 picture1.JPG](https://commons.wikimedia.org/wiki/File:ZiL_131_picture1.JPG) - Alf van Beem - [CC0](https://creativecommons.org/publicdomain/zero/1.0/)
- [КамАЗ-43101.JPG](https://commons.wikimedia.org/wiki/File:%D0%9A%D0%B0%D0%BC%D0%90%D0%97-43101.JPG) - Milhouse35 - [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)
- [Army fuel tanker based on KamAZ-63501 chassis during the "Armiya 2020" exhibition.jpg](https://commons.wikimedia.org/wiki/File:Army_fuel_tanker_based_on_KamAZ-63501_chassis_during_the_%22Armiya_2020%22_exhibition.jpg) - Kirill Borisenko - [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- [M116 howitzer and M49 truck.jpg](https://commons.wikimedia.org/wiki/File:M116_howitzer_and_M49_truck.jpg) - Greg Goebel - [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/)

## Software

- [Tauri](https://tauri.app) - MIT or Apache-2.0
- [Preact](https://preactjs.com) and [@preact/signals](https://github.com/preactjs/signals) - MIT
- [serde](https://serde.rs), [ureq](https://github.com/algesten/ureq), [tiny_http](https://github.com/tiny-http/tiny-http), [sha2](https://github.com/RustCrypto/hashes), [native-tls](https://github.com/sfackler/rust-native-tls) - MIT or Apache-2.0
- Fonts: [Barlow Semi Condensed](https://github.com/jpt/barlow) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) - SIL Open Font License 1.1

Exact versions are pinned in `Cargo.lock` and `ui/package-lock.json`.
