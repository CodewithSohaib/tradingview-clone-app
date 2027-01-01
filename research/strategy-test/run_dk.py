"""run2 on the long Dukascopy history. DK_SINCE / DK_CUTS / DK_COST set the period, the split dates and the cost multiplier."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import pool, run2
root, outdir = sys.argv[1], sys.argv[2]
for job in sys.argv[3:]:
    name, tfs = job.split(":"); b, dc, cuts = pool.dataset(root, name)
    for tf in tfs.split(","): run2.run(b, int(tf) * 60, dc, cuts, f"{outdir}/{name}_{tf}", 60)
