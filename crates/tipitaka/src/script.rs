//! Pali between Roman, Myanmar and Thai letters. Pali's sounds map one to one, so this is rules, not a model. Checked
//! against the same paragraphs in all three scripts (`tests/convert.rs`). Anything that is not Pali is left as it is.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Script {
    Roman,
    Myanmar,
    Thai,
}

/// Roman, Myanmar, Thai. Aspirates come first, so `kh` is read before `k`.
const CONSONANTS: [(&str, char, char); 33] = [
    ("kh", 'ခ', 'ข'),
    ("gh", 'ဃ', 'ฆ'),
    ("ch", 'ဆ', 'ฉ'),
    ("jh", 'ဈ', 'ฌ'),
    ("ṭh", 'ဌ', 'ฐ'),
    ("ḍh", 'ဎ', 'ฒ'),
    ("th", 'ထ', 'ถ'),
    ("dh", 'ဓ', 'ธ'),
    ("ph", 'ဖ', 'ผ'),
    ("bh", 'ဘ', 'ภ'),
    ("k", 'က', 'ก'),
    ("g", 'ဂ', 'ค'),
    ("ṅ", 'င', 'ง'),
    ("c", 'စ', 'จ'),
    ("j", 'ဇ', 'ช'),
    ("ñ", 'ဉ', 'ญ'),
    ("ṭ", 'ဋ', 'ฏ'),
    ("ḍ", 'ဍ', 'ฑ'),
    ("ṇ", 'ဏ', 'ณ'),
    ("t", 'တ', 'ต'),
    ("d", 'ဒ', 'ท'),
    ("n", 'န', 'น'),
    ("p", 'ပ', 'ป'),
    ("b", 'ဗ', 'พ'),
    ("m", 'မ', 'ม'),
    ("y", 'ယ', 'ย'),
    ("r", 'ရ', 'ร'),
    ("l", 'လ', 'ล'),
    ("v", 'ဝ', 'ว'),
    ("s", 'သ', 'ส'),
    ("h", 'ဟ', 'ห'),
    ("ḷ", 'ဠ', 'ฬ'),
    ("ss", 'ဿ', 'ส'),
];
/// Roman, the Myanmar letter that begins a word, the Myanmar sign after a consonant, the Thai sign.
const VOWELS: [(char, &str, &str, &str); 8] = [
    ('a', "အ", "", ""),
    ('ā', "အာ", "ာ", "า"),
    ('i', "ဣ", "ိ", "ิ"),
    ('ī', "ဤ", "ီ", "ี"),
    ('u', "ဥ", "ု", "ุ"),
    ('ū', "ဦ", "ူ", "ู"),
    ('e', "ဧ", "ေ", "เ"),
    ('o', "ဩ", "ော", "โ"),
];
const DIGITS: [(char, char, char); 10] = [
    ('0', '၀', '๐'),
    ('1', '၁', '๑'),
    ('2', '၂', '๒'),
    ('3', '၃', '๓'),
    ('4', '၄', '๔'),
    ('5', '၅', '๕'),
    ('6', '၆', '๖'),
    ('7', '၇', '๗'),
    ('8', '၈', '๘'),
    ('9', '၉', '๙'),
];
/// The script's letters that the fonts of the texts write differently from plain Thai.
const THAI_FORMS: [(char, char); 2] = [('\u{f70f}', 'ญ'), ('\u{f700}', 'ฐ')];

/// Which script the text is mostly in.
pub fn detect(text: &str) -> Script {
    if text.chars().any(|c| ('\u{1000}'..='\u{109f}').contains(&c)) {
        Script::Myanmar
    } else if text.chars().any(|c| ('\u{e00}'..='\u{e7f}').contains(&c)) {
        Script::Thai
    } else {
        Script::Roman
    }
}

/// One Pali sound.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Sound {
    Consonant(usize),
    Vowel(usize),
    /// ṃ
    Nasal,
    Other(char),
}

fn consonant(roman: &str) -> usize {
    CONSONANTS.iter().position(|c| c.0 == roman).unwrap_or(0)
}

fn from_roman(text: &str) -> Vec<Sound> {
    let chars: Vec<char> = text.chars().flat_map(char::to_lowercase).collect();
    let mut sounds = Vec::with_capacity(chars.len());
    let mut at = 0;
    while at < chars.len() {
        let two: String = chars[at..chars.len().min(at + 2)].iter().collect();
        let one = chars[at].to_string();
        if let Some(found) = CONSONANTS.iter().position(|c| c.0 == two && c.0 != "ss" && two.chars().count() == 2) {
            sounds.push(Sound::Consonant(found));
            at += 2;
            continue;
        }
        sounds.push(if let Some(found) = CONSONANTS.iter().position(|c| c.0 == one) {
            Sound::Consonant(found)
        } else if let Some(found) = VOWELS.iter().position(|v| v.0 == chars[at]) {
            Sound::Vowel(found)
        } else if chars[at] == 'ṃ' || chars[at] == 'ṁ' {
            Sound::Nasal
        } else {
            Sound::Other(chars[at])
        });
        at += 1;
    }
    sounds
}

fn from_myanmar(text: &str) -> Vec<Sound> {
    let chars: Vec<char> = text.chars().filter(|c| !matches!(c, '\u{200b}'..='\u{200d}')).collect();
    let mut sounds = Vec::with_capacity(chars.len());
    let mut at = 0;
    // After a consonant the `a` is unwritten: it is added when nothing takes its place.
    let mut bare = false;
    let next = |at: usize| chars.get(at).copied().unwrap_or(' ');
    while at < chars.len() {
        let c = chars[at];
        let medial = match c {
            '\u{103b}' => Some("y"),
            '\u{103c}' => Some("r"),
            '\u{103d}' => Some("v"),
            '\u{103e}' => Some("h"),
            _ => None,
        };
        let sign = match c {
            'ာ' | 'ါ' => Some('ā'),
            'ိ' => Some('i'),
            'ီ' => Some('ī'),
            'ု' => Some('u'),
            'ူ' => Some('ū'),
            'ေ' if matches!(next(at + 1), 'ာ' | 'ါ') => Some('o'),
            'ေ' => Some('e'),
            _ => None,
        };
        let vowel = |v: char| Sound::Vowel(VOWELS.iter().position(|x| x.0 == v).unwrap_or(0));
        if let Some(found) = CONSONANTS.iter().position(|x| x.1 == c).or((c == 'ည').then(|| consonant("ñ"))) {
            if bare {
                sounds.push(vowel('a'));
            }
            sounds.push(Sound::Consonant(found));
            if c == 'ည' {
                sounds.push(Sound::Consonant(found));
            }
            bare = true;
            // Kinzi: ṅ written above the next consonant.
            if c == 'င' && next(at + 1) == '\u{103a}' && next(at + 2) == '\u{1039}' {
                bare = false;
                at += 2;
            }
        } else if let Some(m) = medial {
            sounds.push(Sound::Consonant(consonant(m)));
            bare = true;
        } else if c == '\u{1039}' {
            bare = false;
        } else if let Some(v) = sign {
            sounds.push(vowel(v));
            bare = false;
            if v == 'o' {
                at += 1;
            }
        } else {
            if bare {
                sounds.push(vowel('a'));
                bare = false;
            }
            if c == 'အ' {
                if matches!(next(at + 1), 'ာ' | 'ါ') {
                    sounds.push(vowel('ā'));
                    at += 1;
                } else {
                    sounds.push(vowel('a'));
                }
            } else if let Some(v) = VOWELS.iter().position(|v| v.1.chars().count() == 1 && v.1.starts_with(c)) {
                sounds.push(Sound::Vowel(v));
            } else if c == 'ံ' {
                sounds.push(Sound::Nasal);
            } else {
                sounds.push(Sound::Other(match c {
                    '၊' => ',',
                    '။' => '.',
                    _ => DIGITS.iter().find(|d| d.1 == c).map_or(c, |d| d.0),
                }));
            }
        }
        // A nasal sign or the end of the word leaves the unwritten `a` in place.
        if bare && (next(at + 1) == 'ံ' || !matches!(next(at + 1), '\u{1000}'..='\u{109f}') || matches!(next(at + 1), '၊' | '။' | '၀'..='၉')) {
            sounds.push(vowel('a'));
            bare = false;
        }
        at += 1;
    }
    sounds
}

fn from_thai(text: &str) -> Vec<Sound> {
    let chars: Vec<char> = text
        .chars()
        .filter(|c| !matches!(c, '\u{200b}'..='\u{200d}'))
        .map(|c| THAI_FORMS.iter().find(|f| f.0 == c).map_or(c, |f| f.1))
        .collect();
    let mut sounds = Vec::with_capacity(chars.len());
    let vowel = |v: char| Sound::Vowel(VOWELS.iter().position(|x| x.0 == v).unwrap_or(0));
    // เ and โ are written before the consonant they follow.
    let mut ahead: Option<char> = None;
    let mut at = 0;
    while at < chars.len() {
        let c = chars[at];
        let next = chars.get(at + 1).copied().unwrap_or(' ');
        let sign = |c: char| match c {
            'า' => Some('ā'),
            'ิ' => Some('i'),
            'ี' => Some('ī'),
            'ุ' => Some('u'),
            'ู' => Some('ū'),
            _ => None,
        };
        if c == 'เ' || c == 'โ' {
            ahead = Some(if c == 'เ' { 'e' } else { 'o' });
        } else if c == 'อ' {
            if let Some(v) = ahead.take() {
                sounds.push(vowel(v));
            } else if let Some(v) = sign(next) {
                sounds.push(vowel(v));
                at += 1;
            } else {
                sounds.push(vowel('a'));
            }
        } else if let Some(found) = CONSONANTS.iter().position(|x| x.2 == c && x.0 != "ss") {
            sounds.push(Sound::Consonant(found));
            if next == 'ฺ' {
                at += 1;
            } else if let Some(v) = ahead.take() {
                sounds.push(vowel(v));
            } else if let Some(v) = sign(next) {
                sounds.push(vowel(v));
                at += 1;
            } else {
                sounds.push(vowel('a'));
            }
        } else if c == 'ํ' {
            sounds.push(Sound::Nasal);
        } else {
            sounds.push(Sound::Other(match c {
                'ฯ' => '.',
                _ => DIGITS.iter().find(|d| d.2 == c).map_or(c, |d| d.0),
            }));
        }
        at += 1;
    }
    sounds
}

fn to_roman(sounds: &[Sound]) -> String {
    sounds
        .iter()
        .map(|sound| match *sound {
            Sound::Consonant(i) => CONSONANTS[i].0.to_owned(),
            Sound::Vowel(i) => VOWELS[i].0.to_string(),
            Sound::Nasal => "ṃ".to_owned(),
            Sound::Other(c) => c.to_string(),
        })
        .collect()
}

fn to_thai(sounds: &[Sound]) -> String {
    let mut out = String::new();
    let mut at = 0;
    while at < sounds.len() {
        match sounds[at] {
            Sound::Consonant(i) => {
                let letter = if CONSONANTS[i].0 == "ss" {
                    "สฺส".to_owned()
                } else {
                    CONSONANTS[i].2.to_string()
                };
                match sounds.get(at + 1) {
                    Some(Sound::Vowel(v)) => {
                        let (roman, _, _, sign) = VOWELS[*v];
                        if roman == 'e' || roman == 'o' {
                            out.push_str(sign);
                            out.push_str(&letter);
                        } else {
                            out.push_str(&letter);
                            out.push_str(sign);
                        }
                        at += 1;
                    }
                    _ => {
                        out.push_str(&letter);
                        out.push('ฺ');
                    }
                }
            }
            Sound::Vowel(v) => {
                let (roman, _, _, sign) = VOWELS[v];
                if roman == 'e' || roman == 'o' {
                    out.push_str(sign);
                    out.push('อ');
                } else {
                    out.push('อ');
                    out.push_str(sign);
                }
            }
            Sound::Nasal => out.push('ํ'),
            Sound::Other(c) => out.push(DIGITS.iter().find(|d| d.0 == c).map_or(c, |d| d.2)),
        }
        at += 1;
    }
    out
}

fn to_myanmar(sounds: &[Sound]) -> String {
    let roman = |i: usize| CONSONANTS[i].0;
    let mut out = String::new();
    // The consonant that the signs hang from: it decides the tall ā.
    let mut base = ' ';
    let mut at = 0;
    while at < sounds.len() {
        match sounds[at] {
            Sound::Consonant(first) => {
                // A whole cluster is written at once.
                let mut cluster = vec![first];
                while let Some(Sound::Consonant(i)) = sounds.get(at + cluster.len()) {
                    cluster.push(*i);
                }
                at += cluster.len();
                let mut k = 0;
                let mut stacked = false;
                // Two stacks take the tall ā though their top letter alone would not: က္ခါ and ဒ္ဓါ.
                let tall_stack = matches!(cluster.as_slice(), [first, second] if matches!((roman(*first), roman(*second)), ("k", "kh") | ("d", "dh")));
                while k < cluster.len() {
                    let this = roman(cluster[k]);
                    let after = cluster.get(k + 1).map(|i| roman(*i));
                    if this == "ṅ" && after.is_some() {
                        out.push_str("င\u{103a}\u{1039}");
                        stacked = false;
                        k += 1;
                        continue;
                    }
                    let letter = match (this, after) {
                        ("ñ", Some("ñ")) => {
                            k += 1;
                            'ည'
                        }
                        ("s", Some("s")) => {
                            k += 1;
                            'ဿ'
                        }
                        _ => CONSONANTS[cluster[k]].1,
                    };
                    let medial = match this {
                        "y" => Some('\u{103b}'),
                        "r" => Some('\u{103c}'),
                        "v" => Some('\u{103d}'),
                        "h" => Some('\u{103e}'),
                        _ => None,
                    };
                    let after_consonant = k > 0 && !(k == 1 && roman(cluster[0]) == "ṅ");
                    match medial {
                        Some(m) if after_consonant => out.push(m),
                        _ => {
                            if stacked {
                                out.push('\u{1039}');
                            } else {
                                base = letter;
                            }
                            out.push(letter);
                            stacked = true;
                        }
                    }
                    k += 1;
                }
                match sounds.get(at) {
                    Some(Sound::Vowel(v)) => {
                        let tall = (matches!(base, 'ခ' | 'ဂ' | 'င' | 'ပ' | 'ဝ') && out.ends_with(base)) || tall_stack;
                        match VOWELS[*v].0 {
                            'ā' => out.push(if tall { 'ါ' } else { 'ာ' }),
                            'o' => {
                                out.push('ေ');
                                out.push(if tall { 'ါ' } else { 'ာ' });
                            }
                            _ => out.push_str(VOWELS[*v].2),
                        }
                        at += 1;
                    }
                    // A consonant with no vowel at the end of a word.
                    _ => out.push('\u{103a}'),
                }
                continue;
            }
            Sound::Vowel(v) => out.push_str(VOWELS[v].1),
            Sound::Nasal => out.push('ံ'),
            Sound::Other(c) => out.push(match c {
                ',' => '၊',
                '.' => '။',
                _ => DIGITS.iter().find(|d| d.0 == c).map_or(c, |d| d.1),
            }),
        }
        at += 1;
    }
    out
}

/// `text`, in whichever of the three it is, written in `to`.
pub fn convert(text: &str, to: Script) -> String {
    let from = detect(text);
    if from == to {
        return text.to_owned();
    }
    let sounds = match from {
        Script::Roman => from_roman(text),
        Script::Myanmar => from_myanmar(text),
        Script::Thai => from_thai(text),
    };
    match to {
        Script::Roman => to_roman(&sounds),
        Script::Myanmar => to_myanmar(&sounds),
        Script::Thai => to_thai(&sounds),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_homage_goes_round_all_three() {
        let roman = "namo tassa bhagavato arahato sammāsambuddhassa";
        let myanmar = "နမော တဿ ဘဂဝတော အရဟတော သမ္မာသမ္ဗုဒ္ဓဿ";
        let thai = "นโม ตสฺส ภควโต อรหโต สมฺมาสมฺพุทฺธสฺส";
        assert_eq!(convert(roman, Script::Myanmar), myanmar);
        assert_eq!(convert(roman, Script::Thai), thai);
        assert_eq!(convert(myanmar, Script::Roman), roman);
        assert_eq!(convert(thai, Script::Roman), roman);
        assert_eq!(convert("saṅgho", Script::Myanmar), "သင်္ဃော");
        assert_eq!(convert("သင်္ဃော", Script::Roman), "saṅgho");
    }
}
