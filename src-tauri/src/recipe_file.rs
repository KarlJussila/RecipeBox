//! Recipe files: some recipes from one box, to be added to another. Unlike a backup, which
//! replaces the whole library, importing one only adds. A `.recipebox` file is a zip with
//! `recipes.json` and the recipes' photos in `images/`.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;

use crate::db::{Db, Recipe};
use crate::{backup, fetch};

const RECIPES_ENTRY: &str = "recipes.json";
/// Raised only when an older app would misread the file. Fields can be added without it.
const FORMAT: u32 = 1;
const NOT_OURS: &str = "That file isn't a Recipe Box recipe file.";

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contents {
    format: u32,
    recipes: Vec<Recipe>,
    /// The category of each tag the recipes use, for tags the other box doesn't have.
    #[serde(default)]
    tag_categories: HashMap<String, String>,
}

/// A recipe in a file, as the list to choose from shows it.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    pub id: String,
    pub title: String,
    pub source_name: Option<String>,
    pub tags: Vec<String>,
    /// Whether the box already has it.
    pub in_box: bool,
}

/// Writes the recipes with these ids to `dest`, in that order.
pub fn export(db: &Db, images_dir: &Path, ids: &[String], dest: &Path) -> Result<(), String> {
    let mut recipes = Vec::new();
    for id in ids {
        recipes.extend(db.get(id)?);
    }
    let used: std::collections::HashSet<&String> = recipes.iter().flat_map(|r| &r.tags).collect();
    let tag_categories =
        db.all_tags()?.into_iter().filter(|t| used.contains(&t.name)).filter_map(|t| Some((t.name, t.category?))).collect();

    let mut zip = zip::ZipWriter::new(File::create(dest).map_err(err)?);
    let options = SimpleFileOptions::default();
    // Images are already compressed; storing them avoids wasted effort.
    let stored = options.compression_method(zip::CompressionMethod::Stored);
    for recipe in &mut recipes {
        let Some(name) = &recipe.image else { continue };
        let Ok(bytes) = std::fs::read(images_dir.join(name)) else {
            recipe.image = None;
            continue;
        };
        zip.start_file(format!("{}{name}", backup::IMAGES_PREFIX), stored).map_err(err)?;
        zip.write_all(&bytes).map_err(err)?;
    }
    zip.start_file(RECIPES_ENTRY, options).map_err(err)?;
    let contents = Contents { format: FORMAT, recipes, tag_categories };
    zip.write_all(&serde_json::to_vec_pretty(&contents).map_err(err)?).map_err(err)?;
    zip.finish().map_err(err)?;
    Ok(())
}

fn open(src: &Path) -> Result<(zip::ZipArchive<File>, Contents), String> {
    let mut archive = zip::ZipArchive::new(File::open(src).map_err(err)?).map_err(|_| NOT_OURS)?;
    let text = read(&mut archive, RECIPES_ENTRY).ok_or(NOT_OURS)?;
    let format = serde_json::from_slice::<serde_json::Value>(&text).ok().and_then(|v| v["format"].as_u64()).ok_or(NOT_OURS)?;
    if format > u64::from(FORMAT) {
        return Err("That file was made by a newer Recipe Box. Update the app, then try again.".into());
    }
    let contents = serde_json::from_slice(&text).map_err(|_| NOT_OURS)?;
    Ok((archive, contents))
}

fn read(archive: &mut zip::ZipArchive<File>, name: &str) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    archive.by_name(name).ok()?.read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

/// The recipes in a file, and whether the box has each one: the same recipe, or one saved from the same page.
pub fn list(db: &Db, src: &Path) -> Result<Vec<Listed>, String> {
    let (_, contents) = open(src)?;
    contents
        .recipes
        .into_iter()
        .map(|r| {
            let same_page = match &r.source_url {
                Some(url) => db.find_by_source_url(url)?.is_some(),
                None => false,
            };
            let in_box = same_page || db.get(&r.id)?.is_some();
            Ok(Listed { id: r.id, title: r.title, source_name: r.source_name, tags: r.tags, in_box })
        })
        .collect()
}

/// Adds the recipes with these ids from a file, and returns their ids in the box. One the box
/// already has is added as a second copy, so nothing in the box is ever changed.
pub fn import(db: &mut Db, images_dir: &Path, src: &Path, ids: &[String]) -> Result<Vec<String>, String> {
    let (mut archive, contents) = open(src)?;
    let mut recipes: Vec<Recipe> = contents.recipes.into_iter().filter(|r| ids.contains(&r.id)).collect();
    // They're new to this box, so they show first in it, in the order they were first saved.
    recipes.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    let now = chrono::Utc::now();
    let mut added = Vec::new();
    for (i, mut recipe) in recipes.into_iter().enumerate() {
        if db.get(&recipe.id)?.is_some() {
            recipe.id = String::new();
        }
        recipe.created_at = (now - chrono::Duration::seconds(i as i64)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        // Saved under a new name, once it's checked to be a picture.
        recipe.image = recipe
            .image
            .and_then(|name| read(&mut archive, &format!("{}{name}", backup::IMAGES_PREFIX)))
            .and_then(|bytes| fetch::save_image(&bytes, images_dir).ok());
        db.save(&mut recipe)?;
        added.push(recipe.id);
    }
    db.fill_tag_categories(&contents.tag_categories)?;
    Ok(added)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const PHOTO: &[u8] = b"\x89PNG photo";

    /// An empty box in its own folder, with a place for photos.
    fn new_box() -> (Db, PathBuf) {
        let dir = std::env::temp_dir().join(format!("recipebox-file-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        (Db::open(&dir.join("recipes.db")).unwrap(), dir)
    }

    fn recipe(title: &str, saved: &str) -> Recipe {
        Recipe { title: title.into(), created_at: saved.into(), ..Default::default() }
    }

    #[test]
    fn recipes_go_from_one_box_to_another_whole() {
        let (mut from, from_dir) = new_box();
        let (mut to, to_dir) = new_box();
        std::fs::write(from_dir.join("pie.png"), PHOTO).unwrap();
        let mut pie = Recipe {
            source_url: Some("https://example.com/pie".into()),
            image: Some("pie.png".into()),
            servings: Some("6–8".into()),
            cook_minutes: Some(50),
            ingredients: "# Crust\n1 cup flour".into(),
            instructions: "Bake.".into(),
            tips: "Keeps a week.".into(),
            notes: "Less sugar!".into(),
            keywords: vec!["autumn".into()],
            tags: vec!["Family Classics".into(), "Pie".into()],
            ..recipe("Apple Pie", "2026-01-01T00:00:00Z")
        };
        from.save(&mut pie).unwrap();
        from.set_tag_category("Family Classics", Some("Occasion")).unwrap();
        let mut soup = recipe("Soup", "2026-02-01T00:00:00Z");
        from.save(&mut soup).unwrap();
        let mut left_out = recipe("Toast", "2026-03-01T00:00:00Z");
        from.save(&mut left_out).unwrap();

        let file = from_dir.join("two.recipebox");
        export(&from, &from_dir, &[pie.id.clone(), soup.id.clone()], &file).unwrap();
        let listed = list(&to, &file).unwrap();
        assert_eq!(listed.iter().map(|r| (r.title.as_str(), r.in_box)).collect::<Vec<_>>(), [("Apple Pie", false), ("Soup", false)]);

        let added = import(&mut to, &to_dir, &file, &[pie.id.clone(), soup.id.clone()]).unwrap();
        assert_eq!(added.len(), 2);
        let got = to.get(&pie.id).unwrap().unwrap();
        let photo = got.image.clone().unwrap();
        assert_eq!(std::fs::read(to_dir.join(&photo)).unwrap(), PHOTO);
        // Everything but its photo's file name and when it was saved.
        let same = |r: &Recipe| {
            serde_json::to_value(Recipe { image: None, created_at: String::new(), updated_at: String::new(), ..r.clone() }).unwrap()
        };
        assert_eq!(same(&got), same(&pie));
        assert!(to.all_tags().unwrap().iter().any(|t| t.name == "Family Classics" && t.category.as_deref() == Some("Occasion")));
        // New to this box, and still newest first.
        assert_eq!(to.list().unwrap().iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["Soup", "Apple Pie"]);
        assert!(got.created_at.as_str() > "2026-03-01");
    }

    #[test]
    fn files_from_when_there_were_favorites_still_import() {
        let (mut db, dir) = new_box();
        let file = dir.join("old.recipebox");
        let mut zip = zip::ZipWriter::new(File::create(&file).unwrap());
        zip.start_file(RECIPES_ENTRY, SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"{"format": 1, "recipes": [{"id": "a", "title": "Soup", "favorite": true}]}"#).unwrap();
        zip.finish().unwrap();
        import(&mut db, &dir, &file, &["a".into()]).unwrap();
        assert_eq!(db.get("a").unwrap().unwrap().title, "Soup");
    }

    #[test]
    fn importing_never_changes_a_recipe_in_the_box() {
        let (mut db, dir) = new_box();
        let mut mine = Recipe { source_url: Some("https://example.com/soup".into()), ..recipe("Soup", "") };
        db.save(&mut mine).unwrap();
        let file = dir.join("soup.recipebox");
        export(&db, &dir, &[mine.id.clone()], &file).unwrap();
        mine.notes = "More salt".into();
        db.save(&mut mine).unwrap();

        assert!(list(&db, &file).unwrap()[0].in_box);
        let added = import(&mut db, &dir, &file, &[mine.id.clone()]).unwrap();
        assert_ne!(added[0], mine.id);
        assert_eq!(db.get(&mine.id).unwrap().unwrap().notes, "More salt");
        assert_eq!(db.list().unwrap().len(), 2);

        // The same page saved separately in another box counts as the same recipe.
        let (mut other, _) = new_box();
        other.save(&mut Recipe { id: String::new(), ..mine.clone() }).unwrap();
        assert!(list(&other, &file).unwrap()[0].in_box);
    }

    #[test]
    fn other_files_are_turned_away() {
        let (db, dir) = new_box();
        let text = dir.join("notes.recipebox");
        std::fs::write(&text, "hello").unwrap();
        assert_eq!(list(&db, &text).unwrap_err(), NOT_OURS);

        let backup = dir.join("backup.zip");
        backup::export(&db, &dir, &backup).unwrap();
        assert!(list(&db, &backup).unwrap_err() == NOT_OURS);

        let newer = dir.join("newer.recipebox");
        let mut zip = zip::ZipWriter::new(File::create(&newer).unwrap());
        zip.start_file(RECIPES_ENTRY, SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"{"format": 2, "pages": []}"#).unwrap();
        zip.finish().unwrap();
        assert!(list(&db, &newer).unwrap_err().contains("newer"));
    }
}
