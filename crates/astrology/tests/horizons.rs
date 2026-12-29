//! The planets against NASA's JPL Horizons (geocentric apparent ecliptic longitude of date, quantity 31, asked on 2026-12-29).
//! A new XALEN version is taken only when this passes on it.
use tara_astrology::chart::longitude;
use xalen_ephem::{Almanac, Body};

/// 1948-01-03 23:30, 1975-06-15 06:00, 1990-03-15 06:30, 2000-01-01 12:00, 2024-04-08 18:00, 2026-12-29 00:00 UT.
const TIMES: [f64; 6] = [2432554.47916667, 2442578.75, 2447965.77083333, 2451545.0, 2460409.25, 2461403.5];

const JPL: [(Body, [f64; 6]); 9] = [
    (Body::Sun, [282.5148312, 83.5397807, 354.411479, 280.3689092, 19.3861885, 277.2631173]),
    (Body::Moon, [198.8525802, 155.2592503, 217.0157213, 223.323786, 19.1832147, 165.0717981]),
    (Body::Mercury, [282.7694326, 76.8823389, 350.7801826, 271.8892699, 24.8070865, 275.1144367]),
    (Body::Venus, [312.6064131, 128.8581265, 308.9410945, 241.5657794, 4.427195, 230.5253677]),
    (Body::Mars, [157.4772322, 18.5039018, 302.6715027, 327.9632921, 343.0401557, 159.4788356]),
    (Body::Jupiter, [255.7746747, 19.2653875, 91.3655997, 25.2530685, 49.042528, 146.6105519]),
    (Body::Saturn, [141.8351897, 108.6427013, 293.3182185, 40.3956366, 344.4536677, 8.2266214]),
    (Body::Uranus, [83.3848392, 208.5632402, 279.2138435, 314.809168, 51.1703807, 62.3962934]),
    (Body::Neptune, [192.9576247, 250.0577724, 284.2891825, 303.1930007, 358.1896143, 1.6878045]),
];

#[test]
fn planets_agree_with_nasa() {
    let almanac = Almanac::default_vedic();
    let mut worst = (0.0_f64, String::new());
    for (body, expected) in JPL {
        for (jd, expected) in TIMES.iter().zip(expected) {
            let found = longitude(&almanac, body, *jd).unwrap();
            let apart = ((found - expected + 540.0).rem_euclid(360.0) - 180.0).abs() * 3600.0;
            if apart > worst.0 {
                worst = (apart, format!("{body:?} at {jd}"));
            }
        }
    }
    println!("worst: {:.1} arcseconds, {}", worst.0, worst.1);
    // A chart shows hundredths of a degree (36 arcseconds).
    assert!(worst.0 < 20.0, "{} arcseconds, {}", worst.0, worst.1);
}
