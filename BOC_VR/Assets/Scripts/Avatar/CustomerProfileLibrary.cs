using System.Collections.Generic;
using UnityEngine;

namespace BOC.Avatar
{
    /// <summary>All customer profiles, looked up by id. Put one in a Resources folder named "CustomerProfiles".</summary>
    [CreateAssetMenu(menuName = "BOC/Customer Profile Library", fileName = "CustomerProfiles")]
    public class CustomerProfileLibrary : ScriptableObject
    {
        public List<CustomerProfile> profiles = new List<CustomerProfile>();

        public CustomerProfile Find(string id)
        {
            if (string.IsNullOrEmpty(id)) return null;
            foreach (var p in profiles) if (p != null && p.id == id) return p;
            return null;
        }

        public static CustomerProfileLibrary Load() => Resources.Load<CustomerProfileLibrary>("CustomerProfiles");
    }
}
