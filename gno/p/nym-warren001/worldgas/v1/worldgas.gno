// Package worldgas holds no code: its filetests are the world's gas and
// storage budgets (docs/design-core.md §9.6 and §9.7, Budgets), measured
// against gno.land/r/nym-warren001/world/v1.
//
// They live here, not in the world's own directory, so that they measure
// a fresh world. gno test gives each worker one store for all the packages
// it tests, in path order, and a realm that any test imports runs its init
// in that store: every room another package's test imports registers in
// that worker's world, and every number here would move with it. A /p/
// path sorts before every realm, and no package does that before these
// filetests run, in a parallel run or with -p 1. It is never deployed.
package worldgas
