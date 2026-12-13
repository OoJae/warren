// Package suite holds the Warren attack suite (docs/design-core.md §12): one
// filetest per attack in filetests/, each playing a hostile room from
// gno/r/nym-warren001/attacks against the world and pinning the exact
// refusal or the exact safe output.
//
// The filetests live here rather than in the world's filetests/ because gno
// test initializes every realm that any filetest of a package imports before
// running each of them: in the world's directory the attack rooms would be
// registered in every gas filetest too, and every z_gas_* budget golden
// would move whenever the suite changes.
package suite
